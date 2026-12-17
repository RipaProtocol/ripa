// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {ERC20} from "solmate/src/tokens/ERC20.sol";
import {SafeTransferLib} from "solmate/src/utils/SafeTransferLib.sol";
import {TickMath} from "v4-core/libraries/TickMath.sol";
import {FullMath} from "v4-core/libraries/FullMath.sol";
import {LiquidityAmounts} from "v4-periphery/src/libraries/LiquidityAmounts.sol";
import {Amounts} from "../libraries/Amounts.sol";
import {RipaRules} from "../libraries/RipaRules.sol";

interface IGuardianSource {
    function guardian() external view returns (address);
}

/// @title RipaVault
/// @notice One liquidity strategy on one Uniswap pool. People deposit one token or both and receive shares; the vault
///         keeps the money in a single price range on the pool, collects the trading fees and adds them back. The
///         range follows the preset's fixed rules (RipaRules), and anyone may run a rebalance once the rules say it
///         is due, for a small tip taken from the fees it collects.
///
///         What nobody can do:
///         - take anyone's money. There is no owner, no admin function that moves funds, no fee to a protocol.
///           Shares are the only claim on what the vault holds, and only their holder (or someone the holder approved)
///           can redeem them.
///         - stop a withdrawal. A withdrawal has no price check, no pause and no waiting time, and pays out the
///           holder's share of every token the vault holds and of its position.
///         - move a deposit or a rebalance with a manipulated price. Both run only while the price now sits within
///           MAX_DEVIATION ticks of the pool's 30 minute average, value everything at that average, place ranges
///           around it, and swap no further than the same band.
///
///         The guardian (an address the factory names) can pause new deposits into this vault. That is all it can do.
/// @dev Shares are minted by value added, measured in token1 at the 30 minute average price before and after the
///      deposit, so the depositor pays for its own swap and anything a deposit costs the vault. A fixed virtual share
///      and value make a first-deposit inflation attack cost more than it can take.
abstract contract RipaVault is ERC20 {
    using SafeTransferLib for ERC20;

    uint256 internal constant BPS = 10_000;
    uint256 internal constant VIRTUAL_SHARES = 1e6;
    uint256 internal constant VIRTUAL_VALUE = 1;

    address public immutable factory;
    address public immutable token0;
    address public immutable token1;
    int24 public immutable tickSpacing;
    uint8 public immutable presetId;
    /// @notice When set, only this address may deposit (a fee router's own vault). Zero: anyone.
    address public immutable depositor;

    int24 public lower;
    int24 public upper;
    uint8 public side;
    uint128 public liquidity;
    uint64 public lastRebalance;
    bool public depositsPaused;

    uint256 public totalFees0;
    uint256 public totalFees1;
    uint256 public rebalances;

    uint256 private _locked = 1;
    /// @dev ETH sent with a deposit that has not been counted in yet (a vault whose token0 is native ETH)
    uint256 internal _unpulled;

    event Deposit(address indexed caller, address indexed owner, uint256 shares, uint256 amount0, uint256 amount1);
    event Withdraw(address indexed caller, address indexed receiver, address indexed owner, uint256 shares, uint256 amount0, uint256 amount1);
    event Rebalance(address indexed caller, int24 tick, int24 twap, uint256 volatility, int24 lower, int24 upper, uint8 side, uint256 tip0, uint256 tip1);
    event Compound(address indexed caller, uint256 fees0, uint256 fees1, uint256 tip0, uint256 tip1);
    event Range(int24 lower, int24 upper, uint8 side, uint128 liquidity);
    event DepositsPaused(bool paused);

    error Reentered();
    error Paused();
    error NotGuardian();
    error NotDepositor();
    error ZeroAmount();
    error ZeroAddress();
    error PriceMoved(int24 tick, int24 twap);
    error NoHistory(uint32 age);
    error NotReady(uint8 reason);
    error TooFewShares(uint256 shares);
    error Slippage(uint256 amount0, uint256 amount1);
    error WrongValue();
    error NothingAdded();

    /// @notice Why a rebalance is not ready: 0 ready, 1 in place, 2 too soon, 3 price moved from the average, 4 not
    ///         enough price record, 5 nothing in the vault.
    uint8 public constant READY = 0;

    modifier nonReentrant() {
        if (_locked != 1) revert Reentered();
        _locked = 2;
        _;
        _locked = 1;
    }

    constructor(address factory_, address token0_, address token1_, int24 spacing_, uint8 presetId_, address depositor_, string memory name_, string memory symbol_)
        ERC20(name_, symbol_, 18)
    {
        factory = factory_;
        token0 = token0_;
        token1 = token1_;
        tickSpacing = spacing_;
        presetId = presetId_;
        depositor = depositor_;
        RipaRules.preset(presetId_); // reverts on an unknown preset
    }

    // ------------------------------------------------------------------ the pool, per Uniswap version

    function _spot() internal view virtual returns (uint160 sqrtPriceX96, int24 tick);
    /// @dev Cumulative ticks `secondsAgos` ago, like v3's observe.
    function _observe(uint32[] memory secondsAgos) internal view virtual returns (int56[] memory);
    /// @dev Seconds of price record available.
    function _recordAge() internal view virtual returns (uint32);
    /// @dev Called first in every state-changing function (a v4 vault keeps its own price record).
    function _record() internal virtual {}
    function _add(int24 l, int24 u, uint128 liq) internal virtual;
    /// @dev Removes liquidity and brings the principal into the vault. Fees owed are collected separately first.
    function _remove(int24 l, int24 u, uint128 liq) internal virtual returns (uint256 amount0, uint256 amount1);
    /// @dev Brings the position's fees into the vault.
    function _collect(int24 l, int24 u) internal virtual returns (uint256 fees0, uint256 fees1);
    /// @dev Exact-input swap through the vault's own pool. Returns what went in and what came out.
    function _swap(bool zeroForOne, uint256 amountIn, uint160 limit) internal virtual returns (uint256 spent, uint256 got);
    function _balance(address token) internal view virtual returns (uint256) {
        return ERC20(token).balanceOf(address(this));
    }
    function _send(address token, address to, uint256 amount) internal virtual {
        if (amount > 0) ERC20(token).safeTransfer(to, amount);
    }
    function _pull(address token, uint256 amount) internal virtual returns (uint256 received) {
        if (amount == 0) return 0;
        uint256 b = _balance(token);
        ERC20(token).safeTransferFrom(msg.sender, address(this), amount);
        received = _balance(token) - b;
    }

    // ------------------------------------------------------------------ views

    function rules() public view returns (RipaRules.Preset memory) {
        return RipaRules.preset(presetId);
    }

    function guardian() public view returns (address) {
        return IGuardianSource(factory).guardian();
    }

    /// @notice Everything the vault holds now: idle tokens plus its position at the price now (fees not yet collected
    ///         are left out until the next deposit, withdrawal, compound or rebalance brings them in).
    function totalAmounts() public view returns (uint256 total0, uint256 total1) {
        (uint160 sqrtP,) = _spot();
        (total0, total1) = _amountsAt(sqrtP);
    }

    function _amountsAt(uint160 sqrtP) internal view returns (uint256 total0, uint256 total1) {
        total0 = _balance(token0);
        total1 = _balance(token1);
        if (liquidity > 0) {
            (uint256 a0, uint256 a1) = Amounts.forLiquidity(
                sqrtP, TickMath.getSqrtPriceAtTick(lower), TickMath.getSqrtPriceAtTick(upper), liquidity
            );
            total0 += a0;
            total1 += a1;
        }
    }

    /// @notice A holder's part of totalAmounts.
    function amountsOf(address account) external view returns (uint256 amount0, uint256 amount1) {
        uint256 s = totalSupply;
        if (s == 0) return (0, 0);
        (uint256 t0, uint256 t1) = totalAmounts();
        amount0 = FullMath.mulDiv(t0, balanceOf[account], s);
        amount1 = FullMath.mulDiv(t1, balanceOf[account], s);
    }

    /// @notice The price record's 30 minute average tick.
    function twap() public view returns (int24) {
        uint32 age = _recordAge();
        if (age < RipaRules.TWAP_WINDOW) revert NoHistory(age);
        uint32[] memory ago = new uint32[](2);
        ago[0] = RipaRules.TWAP_WINDOW;
        int56[] memory c = _observe(ago);
        int56 d = c[1] - c[0];
        int24 t = int24(d / int56(uint56(RipaRules.TWAP_WINDOW)));
        if (d < 0 && d % int56(uint56(RipaRules.TWAP_WINDOW)) != 0) t--;
        return t;
    }

    /// @notice Mean hourly move of the average tick over the last 12 hours (or as much record as there is, at least
    ///         an hour), and the step it was read at.
    function volatility() public view returns (uint256 vol, uint32 step) {
        uint32 age = _recordAge();
        uint32 window = age < RipaRules.VOL_WINDOW ? age : RipaRules.VOL_WINDOW;
        if (window < RipaRules.VOL_MIN_WINDOW) revert NoHistory(age);
        step = window / RipaRules.VOL_POINTS;
        uint32[] memory ago = new uint32[](RipaRules.VOL_POINTS + 1);
        for (uint32 i; i <= RipaRules.VOL_POINTS; i++) {
            ago[i] = step * (RipaRules.VOL_POINTS - i);
        }
        vol = RipaRules.volatility(_observe(ago), step);
    }

    /// @notice Whether a rebalance would run now, why not, and the range it would place.
    function readiness()
        external
        view
        returns (uint8 reason, int24 tick, int24 avgTick, uint256 vol, int24 nextLower, int24 nextUpper, uint8 nextSide)
    {
        (uint160 sqrtP, int24 t) = _spot();
        tick = t;
        if (_recordAge() < RipaRules.VOL_MIN_WINDOW) return (4, tick, 0, 0, 0, 0, 0);
        avgTick = twap();
        (vol,) = volatility();
        (nextLower, nextUpper, nextSide) = _nextRange(sqrtP, tick, avgTick, vol);
        reason = _reason(tick, avgTick);
    }

    function _reason(int24 tick, int24 avgTick) internal view returns (uint8) {
        (uint256 t0, uint256 t1) = totalAmounts();
        if (totalSupply == 0 || (t0 == 0 && t1 == 0)) return 5;
        int24 dev = tick > avgTick ? tick - avgTick : avgTick - tick;
        if (dev > RipaRules.MAX_DEVIATION) return 3;
        if (liquidity > 0 && !RipaRules.outOfPlace(RipaRules.preset(presetId), tick, lower, upper, side)) return 1;
        if (block.timestamp < uint256(lastRebalance) + RipaRules.MIN_INTERVAL) return 2;
        return READY;
    }

    function _nextRange(uint160 sqrtP, int24 tick, int24 avgTick, uint256 vol)
        internal
        view
        returns (int24 l, int24 u, uint8 s)
    {
        RipaRules.Preset memory p = RipaRules.preset(presetId);
        int24 half = RipaRules.halfWidth(p, vol, tickSpacing);
        (uint256 t0, uint256 t1) = _amountsAt(sqrtP);
        bool more0 = _value0(t0, TickMath.getSqrtPriceAtTick(avgTick)) >= t1;
        if (p.kind == RipaRules.Kind.FeeFunded) {
            // a fee-funded vault holding little of token1 places its token0 on one side, and both around the price
            // once token1 is at least a tenth of the value
            uint256 v0 = _value0(t0, TickMath.getSqrtPriceAtTick(avgTick));
            more0 = t1 * 10 < v0 + t1;
        }
        (l, u, s) = RipaRules.range(p, avgTick, tick, tickSpacing, half, more0);
    }

    function _value0(uint256 amount0, uint160 sqrtP) internal pure returns (uint256) {
        return FullMath.mulDiv(FullMath.mulDiv(amount0, sqrtP, 1 << 96), sqrtP, 1 << 96);
    }

    /// @dev Total value in token1 at `sqrtValue`, with the position counted at `sqrtSpot`.
    function _valueAt(uint160 sqrtSpot, uint160 sqrtValue) internal view returns (uint256) {
        (uint256 t0, uint256 t1) = _amountsAt(sqrtSpot);
        return _value0(t0, sqrtValue) + t1;
    }

    // ------------------------------------------------------------------ deposit

    /// @notice Deposit `amount0` of token0 and `amount1` of token1 (either may be zero) and receive shares worth
    ///         what the deposit added. The tokens are swapped as needed to fit the range, at the depositor's cost.
    function deposit(uint256 amount0, uint256 amount1, uint256 minShares, address receiver)
        external
        payable
        nonReentrant
        returns (uint256 shares)
    {
        if (depositsPaused) revert Paused();
        if (depositor != address(0) && msg.sender != depositor) revert NotDepositor();
        if (receiver == address(0)) revert ZeroAddress();
        if (amount0 == 0 && amount1 == 0) revert ZeroAmount();
        if (msg.value != 0 && token0 != address(0)) revert WrongValue();
        _unpulled = msg.value;
        _record();
        (uint160 sqrtP, int24 tick) = _spot();
        int24 avgTick = twap();
        _checkDeviation(tick, avgTick);
        uint160 sqrtAvg = TickMath.getSqrtPriceAtTick(avgTick);
        _bringFees();
        uint256 before = _valueAt(sqrtP, sqrtAvg);

        uint256 in0 = _pullIn(token0, amount0);
        uint256 in1 = _pullIn(token1, amount1);
        if (_unpulled != 0) revert WrongValue();
        if (liquidity == 0) {
            // the first range: the narrowest the preset allows while the record is under an hour old
            uint256 vol;
            if (_recordAge() >= RipaRules.VOL_MIN_WINDOW) (vol,) = volatility();
            (int24 l, int24 u, uint8 s) = _nextRange(sqrtP, tick, avgTick, vol);
            lower = l;
            upper = u;
            side = s;
        }
        if (RipaRules.preset(presetId).swaps) _swapToRange(in0, in1, avgTick);
        _addIdle();

        (sqrtP,) = _spot();
        uint256 afterValue = _valueAt(sqrtP, sqrtAvg);
        if (afterValue <= before) revert NothingAdded();
        shares = FullMath.mulDiv(afterValue - before, totalSupply + VIRTUAL_SHARES, before + VIRTUAL_VALUE);
        if (shares == 0 || shares < minShares) revert TooFewShares(shares);
        _mint(receiver, shares);
        emit Deposit(msg.sender, receiver, shares, in0, in1);
    }

    function _pullIn(address token, uint256 amount) internal virtual returns (uint256) {
        return _pull(token, amount);
    }

    // ------------------------------------------------------------------ withdraw

    /// @notice Redeem `shares` of `owner` for both tokens. Never paused, never price-checked.
    function withdraw(uint256 shares, uint256 min0, uint256 min1, address receiver, address owner)
        external
        nonReentrant
        returns (uint256 amount0, uint256 amount1)
    {
        (amount0, amount1) = _redeem(shares, receiver, owner);
        if (amount0 < min0 || amount1 < min1) revert Slippage(amount0, amount1);
        _send(token0, receiver, amount0);
        _send(token1, receiver, amount1);
        emit Withdraw(msg.sender, receiver, owner, shares, amount0, amount1);
    }

    /// @notice Redeem `shares` of `owner` for one token: the other side is sold through the pool. When that swap cannot
    ///         fill, use withdraw, which always can.
    function withdrawOne(uint256 shares, bool want0, uint256 minOut, address receiver, address owner)
        external
        nonReentrant
        returns (uint256 out)
    {
        (uint256 a0, uint256 a1) = _redeem(shares, receiver, owner);
        if (want0) {
            if (a1 > 0) {
                (, uint256 got) = _swap(false, a1, TickMath.MAX_SQRT_PRICE - 1);
                a0 += got;
            }
            out = a0;
            if (out < minOut) revert Slippage(out, 0);
            _send(token0, receiver, out);
            emit Withdraw(msg.sender, receiver, owner, shares, out, 0);
        } else {
            if (a0 > 0) {
                (, uint256 got) = _swap(true, a0, TickMath.MIN_SQRT_PRICE + 1);
                a1 += got;
            }
            out = a1;
            if (out < minOut) revert Slippage(0, out);
            _send(token1, receiver, out);
            emit Withdraw(msg.sender, receiver, owner, shares, 0, out);
        }
    }

    function _redeem(uint256 shares, address receiver, address owner) internal returns (uint256 amount0, uint256 amount1) {
        if (shares == 0) revert ZeroAmount();
        if (receiver == address(0)) revert ZeroAddress();
        if (msg.sender != owner) {
            uint256 allowed = allowance[owner][msg.sender];
            if (allowed != type(uint256).max) allowance[owner][msg.sender] = allowed - shares;
        }
        uint256 supply = totalSupply;
        _burn(owner, shares);
        _record();
        _bringFees();
        amount0 = FullMath.mulDiv(_balance(token0), shares, supply);
        amount1 = FullMath.mulDiv(_balance(token1), shares, supply);
        if (liquidity > 0) {
            uint128 part = uint128(FullMath.mulDiv(liquidity, shares, supply));
            if (part > 0) {
                liquidity -= part;
                (uint256 r0, uint256 r1) = _remove(lower, upper, part);
                amount0 += r0;
                amount1 += r1;
            }
        }
    }

    // ------------------------------------------------------------------ keeping the position

    /// @notice Run a due rebalance: take the position out, place the preset's range around the 30 minute average and
    ///         put everything back in. Anyone may call it; the caller keeps TIP_BPS of the fees collected.
    function rebalance() external nonReentrant returns (int24 newLower, int24 newUpper) {
        _record();
        (uint160 sqrtP, int24 tick) = _spot();
        if (_recordAge() < RipaRules.VOL_MIN_WINDOW) revert NotReady(4);
        int24 avgTick = twap();
        uint8 why = _reason(tick, avgTick);
        if (why != READY) revert NotReady(why);
        (uint256 vol,) = volatility();
        (uint256 tip0, uint256 tip1) = _bringFees();
        if (liquidity > 0) {
            uint128 liq = liquidity;
            liquidity = 0;
            _remove(lower, upper, liq);
        }
        _payTip(tip0, tip1);
        uint8 s;
        (newLower, newUpper, s) = _nextRange(sqrtP, tick, avgTick, vol);
        lower = newLower;
        upper = newUpper;
        side = s;
        if (RipaRules.preset(presetId).swaps) _swapToRange(_balance(token0), _balance(token1), avgTick);
        _addIdle();
        lastRebalance = uint64(block.timestamp);
        rebalances += 1;
        emit Rebalance(msg.sender, tick, avgTick, vol, newLower, newUpper, s, tip0, tip1);
    }

    /// @notice Collect the fees and add them, and anything idle, to the position without swapping. Anyone may call
    ///         it, while the price sits near its average; the caller keeps TIP_BPS of the fees collected.
    function compound() external nonReentrant returns (uint256 fees0, uint256 fees1) {
        _record();
        (, int24 tick) = _spot();
        _checkDeviation(tick, twap());
        uint256 b0 = totalFees0;
        uint256 b1 = totalFees1;
        (uint256 tip0, uint256 tip1) = _bringFees();
        fees0 = totalFees0 - b0;
        fees1 = totalFees1 - b1;
        _payTip(tip0, tip1);
        _addIdle();
        emit Compound(msg.sender, fees0, fees1, tip0, tip1);
    }

    function setDepositsPaused(bool paused) external {
        if (msg.sender != factory && msg.sender != guardian()) revert NotGuardian();
        depositsPaused = paused;
        emit DepositsPaused(paused);
    }

    // ------------------------------------------------------------------ internals

    function _checkDeviation(int24 tick, int24 avgTick) internal pure {
        int24 dev = tick > avgTick ? tick - avgTick : avgTick - tick;
        if (dev > RipaRules.MAX_DEVIATION) revert PriceMoved(tick, avgTick);
    }

    /// @dev Collects fees into the vault, counts them, and returns the tip on them (not yet paid).
    function _bringFees() internal returns (uint256 tip0, uint256 tip1) {
        if (liquidity == 0) return (0, 0);
        (uint256 f0, uint256 f1) = _collect(lower, upper);
        totalFees0 += f0;
        totalFees1 += f1;
        tip0 = (f0 * RipaRules.TIP_BPS) / BPS;
        tip1 = (f1 * RipaRules.TIP_BPS) / BPS;
    }

    function _payTip(uint256 tip0, uint256 tip1) internal {
        _send(token0, msg.sender, tip0);
        _send(token1, msg.sender, tip1);
    }

    /// @dev Swaps part of `avail0`/`avail1` so they fit the range at the price now, never moving the price past
    ///      MAX_DEVIATION from the average. A swap worth less than a ten-thousandth of the amounts is skipped.
    function _swapToRange(uint256 avail0, uint256 avail1, int24 avgTick) internal {
        (uint160 sqrtP,) = _spot();
        uint160 sqrtL = TickMath.getSqrtPriceAtTick(lower);
        uint160 sqrtU = TickMath.getSqrtPriceAtTick(upper);
        uint256 v0 = _value0(avail0, sqrtP);
        uint256 total = v0 + avail1;
        if (total == 0) return;
        // the share of value the range wants in token1 at this price
        uint256 want1;
        if (sqrtP <= sqrtL) {
            want1 = 0;
        } else if (sqrtP >= sqrtU) {
            want1 = total;
        } else {
            uint128 unit = 1e18;
            (uint256 u0, uint256 u1) = Amounts.forLiquidity(sqrtP, sqrtL, sqrtU, unit);
            uint256 uv0 = _value0(u0, sqrtP);
            want1 = uv0 + u1 == 0 ? 0 : FullMath.mulDiv(total, u1, uv0 + u1);
        }
        uint256 dust = total / 10_000;
        if (avail1 > want1 + dust) {
            uint256 sell1 = avail1 - want1;
            _swap(false, sell1, TickMath.getSqrtPriceAtTick(avgTick + RipaRules.MAX_DEVIATION));
        } else if (want1 > avail1 + dust) {
            uint256 sell0 = FullMath.mulDiv(FullMath.mulDiv(want1 - avail1, 1 << 96, sqrtP), 1 << 96, sqrtP);
            if (sell0 > avail0) sell0 = avail0;
            _swap(true, sell0, TickMath.getSqrtPriceAtTick(avgTick - RipaRules.MAX_DEVIATION));
        }
    }

    /// @dev Adds as much of the idle tokens to the range as fits at the price now.
    function _addIdle() internal {
        if (upper <= lower) return;
        (uint160 sqrtP,) = _spot();
        uint256 b0 = _balance(token0);
        uint256 b1 = _balance(token1);
        // a hair under the balances: the pool rounds the amounts it takes up
        b0 = b0 > 0 ? b0 - b0 / 1e6 - 1 : 0;
        b1 = b1 > 0 ? b1 - b1 / 1e6 - 1 : 0;
        uint128 liq = LiquidityAmounts.getLiquidityForAmounts(
            sqrtP, TickMath.getSqrtPriceAtTick(lower), TickMath.getSqrtPriceAtTick(upper), b0, b1
        );
        if (liq == 0) return;
        _add(lower, upper, liq);
        liquidity += liq;
        emit Range(lower, upper, side, liquidity);
    }
}
