// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {ERC20} from "solmate/src/tokens/ERC20.sol";
import {SafeTransferLib} from "solmate/src/utils/SafeTransferLib.sol";
import {IPoolManager} from "v4-core/interfaces/IPoolManager.sol";
import {IHooks} from "v4-core/interfaces/IHooks.sol";
import {PoolKey} from "v4-core/types/PoolKey.sol";
import {PoolIdLibrary} from "v4-core/types/PoolId.sol";
import {Currency} from "v4-core/types/Currency.sol";
import {StateLibrary} from "v4-core/libraries/StateLibrary.sol";
import {ILaunchCurve, ILaunchFactory, ILaunchFeeEscrow} from "../token/ILaunch.sol";
import {IUniswapV3Factory, IUniswapV3Pool} from "../interfaces/IUniswapV3.sol";

interface IRipaFactoryForRouter {
    function createFeeVaultV3(address pool) external returns (address);
    function createFeeVaultV4(PoolKey calldata key) external returns (address);
    function poolManager() external view returns (IPoolManager);
    function v3Factory() external view returns (IUniswapV3Factory);
}

interface IFeeVault {
    function deposit(uint256 amount0, uint256 amount1, uint256 minShares, address receiver) external payable returns (uint256);
    function record() external;
    function totalAmounts() external view returns (uint256, uint256);
    function token0() external view returns (address);
    function token1() external view returns (address);
    function liquidity() external view returns (uint128);
}

interface IWETH {
    function deposit() external payable;
}

/// @title RipaFeeRouter
/// @notice Fee-funded liquidity for one token. The token's creator fees are pointed here (as the launch's fee
///         recipient, or by anything that sends ETH or tokens here), and the router turns them into liquidity around
///         the token's price, in a fee-funded Ripa vault that only this router can deposit into.
///
///         While the token is still on its launch curve there is no pool to hold liquidity, so the router saves what
///         arrives. Once the token graduates to its Uniswap v4 pool, the router opens its vault there and adds what it
///         saved, then every new fee, in steps: at most one deposit every DEPOSIT_INTERVAL, each at most DEPTH_BPS of
///         the ETH depth the pool already has (more than that waits for the next step).
///
///         The router has no withdraw function and no owner over the money: the vault's shares stay here forever, so
///         the liquidity stays in the pool. The creator can only bind the router to its token, once.
contract RipaFeeRouter {
    using SafeTransferLib for ERC20;
    using PoolIdLibrary for PoolKey;
    using StateLibrary for IPoolManager;

    uint256 public constant BPS = 10_000;
    uint256 public constant DEPTH_BPS = 1_000;
    uint256 public constant DEPOSIT_INTERVAL = 30 minutes;
    uint8 public constant UNBOUND = 0;
    uint8 public constant LAUNCH = 1;
    uint8 public constant V4_POOL = 2;
    uint8 public constant V3_POOL = 3;

    IRipaFactoryForRouter public immutable ripa;
    ILaunchFactory public immutable launch;
    address public immutable creator;
    address public immutable weth;

    uint8 public mode;
    address public token;
    address public vault;
    address public v3Pool;
    PoolKey internal _key;

    uint256 public lastDeposit;
    uint256 public deposits;
    uint256 public totalDeposited0;
    uint256 public totalDeposited1;
    uint256 public totalShares;

    uint256 private _locked = 1;

    event Bound(uint8 mode, address indexed token, bytes32 pool);
    event VaultOpened(address indexed vault);
    event Saved(uint256 eth, uint256 tokens);
    event Deposited(uint256 amount0, uint256 amount1, uint256 shares);

    error NotCreator();
    error AlreadyBound();
    error NotALaunch();
    error NotEthPaired();
    error NotAPool();
    error Reentered();
    error Unbound();

    modifier nonReentrant() {
        if (_locked != 1) revert Reentered();
        _locked = 2;
        _;
        _locked = 1;
    }

    constructor(IRipaFactoryForRouter ripa_, ILaunchFactory launch_, address creator_, address weth_) {
        ripa = ripa_;
        launch = launch_;
        creator = creator_;
        weth = weth_;
    }

    receive() external payable {}

    function poolKey() external view returns (PoolKey memory) {
        return _key;
    }

    // ------------------------------------------------------------------ binding, once

    /// @notice A token from the launch factory, paired with ETH. Its fees should name this router as the recipient
    ///         (or reach it through a splitter).
    function bindLaunch(address t) external {
        _bindCheck();
        if (address(launch) == address(0)) revert NotALaunch();
        ILaunchFactory.Launch memory l = launch.getLaunchedToken(t);
        if (!l.exists || l.token != t) revert NotALaunch();
        if (l.pairToken != address(0)) revert NotEthPaired();
        mode = LAUNCH;
        token = t;
        emit Bound(LAUNCH, t, bytes32(0));
    }

    /// @notice Any token with a Uniswap v4 pool already trading.
    function bindV4(PoolKey calldata key, address t) external {
        _bindCheck();
        if (Currency.unwrap(key.currency0) != t && Currency.unwrap(key.currency1) != t) revert NotAPool();
        (uint160 sqrtP,,,) = ripa.poolManager().getSlot0(key.toId());
        if (sqrtP == 0) revert NotAPool();
        mode = V4_POOL;
        token = t;
        _key = key;
        emit Bound(V4_POOL, t, bytes32(0));
        _open();
    }

    /// @notice Any token with a Uniswap v3 pool already trading.
    function bindV3(address pool, address t) external {
        _bindCheck();
        IUniswapV3Pool p = IUniswapV3Pool(pool);
        if (pool.code.length == 0 || ripa.v3Factory().getPool(p.token0(), p.token1(), p.fee()) != pool) revert NotAPool();
        if (p.token0() != t && p.token1() != t) revert NotAPool();
        mode = V3_POOL;
        token = t;
        v3Pool = pool;
        emit Bound(V3_POOL, t, bytes32(uint256(uint160(pool))));
        _open();
    }

    function _bindCheck() internal view {
        if (msg.sender != creator) revert NotCreator();
        if (mode != UNBOUND) revert AlreadyBound();
    }

    // ------------------------------------------------------------------ the work, anyone

    /// @notice Where the token is now: 0 not bound, 1 saving (on its launch curve), 2 building liquidity, 3 its launch
    ///         was rescued and there is no pool.
    function stage() public view returns (uint8) {
        if (mode == UNBOUND) return 0;
        if (mode != LAUNCH) return 2;
        ILaunchFactory.Launch memory l = launch.getLaunchedToken(token);
        if (l.phase == ILaunchFactory.Phase.PoolCreated) return 2;
        if (l.phase == ILaunchFactory.Phase.Rescued) return 3;
        return 1;
    }

    /// @notice Bring in the fees (from the curve and the launch factory's escrow) and, once the token has a pool, add
    ///         them to its liquidity. Anyone may call it.
    function sweep() external nonReentrant returns (uint256 shares) {
        if (mode == UNBOUND) revert Unbound();
        if (mode == LAUNCH) _claim();
        uint8 s = stage();
        if (s != 2) {
            emit Saved(address(this).balance, ERC20(token).balanceOf(address(this)));
            return 0;
        }
        if (vault == address(0)) _openLaunchPool();
        if (block.timestamp < lastDeposit + DEPOSIT_INTERVAL) return 0;
        try IFeeVault(vault).record() {} catch {}
        shares = _deposit();
    }

    function _claim() internal {
        ILaunchFactory.Launch memory l = launch.getLaunchedToken(token);
        if (l.phase == ILaunchFactory.Phase.Curve) {
            try ILaunchCurve(l.curve).sweepFees(0) {} catch {}
        }
        ILaunchFeeEscrow e = ILaunchFeeEscrow(launch.feeEscrow());
        try e.balanceOf(address(this)) returns (uint256 b) {
            if (b > 0) e.claim();
        } catch {}
        try e.balanceOfToken(address(this), token) returns (uint256 b) {
            if (b > 0) e.claimToken(token);
        } catch {}
    }

    function _openLaunchPool() internal {
        ILaunchFactory.Launch memory l = launch.getLaunchedToken(token);
        _key = PoolKey(Currency.wrap(address(0)), Currency.wrap(token), l.poolFee, l.tickSpacing, IHooks(launch.memeHook()));
        _open();
    }

    function _open() internal {
        vault = mode == V3_POOL ? ripa.createFeeVaultV3(v3Pool) : ripa.createFeeVaultV4(_key);
        emit VaultOpened(vault);
    }

    /// @dev The most ETH (or WETH) one deposit may add: DEPTH_BPS of the pool's ETH depth over the whole range above
    ///      the price (liquidity / sqrt price).
    function _cap(address quote) internal view returns (uint256) {
        uint128 liq;
        uint160 sqrtP;
        bool quoteIs0;
        if (mode == V3_POOL) {
            IUniswapV3Pool p = IUniswapV3Pool(v3Pool);
            (sqrtP,,,,,,) = p.slot0();
            liq = p.liquidity();
            quoteIs0 = p.token0() == quote;
        } else {
            IPoolManager pm = ripa.poolManager();
            (sqrtP,,,) = pm.getSlot0(_key.toId());
            liq = pm.getLiquidity(_key.toId());
            quoteIs0 = Currency.unwrap(_key.currency0) == quote;
        }
        if (sqrtP == 0) return 0;
        uint256 depth = quoteIs0 ? (uint256(liq) << 96) / sqrtP : (uint256(liq) * sqrtP) >> 96;
        return (depth * DEPTH_BPS) / BPS;
    }

    function _deposit() internal returns (uint256 shares) {
        IFeeVault v = IFeeVault(vault);
        address t0 = v.token0();
        address t1 = v.token1();
        // ETH arrives as ETH: a v3 pool or a v4 pool holding WETH gets it wrapped
        if ((t0 == weth || t1 == weth) && address(this).balance > 0) IWETH(weth).deposit{value: address(this).balance}();
        uint256 a0 = t0 == address(0) ? address(this).balance : ERC20(t0).balanceOf(address(this));
        uint256 a1 = ERC20(t1).balanceOf(address(this));
        // the quote side (ETH or WETH) is capped by the pool's depth; the token side goes in whole
        address quote = t0 == token ? t1 : t0;
        uint256 cap = _cap(quote);
        if (quote == t0 && a0 > cap) a0 = cap;
        if (quote == t1 && a1 > cap) a1 = cap;
        if (a0 == 0 && a1 == 0) return 0;
        if (t0 != address(0) && a0 > 0) ERC20(t0).safeApprove(vault, a0);
        if (a1 > 0) ERC20(t1).safeApprove(vault, a1);
        try v.deposit{value: t0 == address(0) ? a0 : 0}(a0, a1, 0, address(this)) returns (uint256 s) {
            shares = s;
            lastDeposit = block.timestamp;
            deposits += 1;
            totalDeposited0 += a0;
            totalDeposited1 += a1;
            totalShares += s;
            emit Deposited(a0, a1, s);
        } catch {
            // the vault refuses while the price is away from its average or its record is young: keep saving
            if (t0 != address(0) && a0 > 0) ERC20(t0).safeApprove(vault, 0);
            if (a1 > 0) ERC20(t1).safeApprove(vault, 0);
        }
    }
}

/// @title RipaRouterFactory
/// @notice Anyone opens a fee router for a token they create. The router is created first (its address is then given
///         as the launch's fee recipient), and bound to the token once it exists.
contract RipaRouterFactory {
    IRipaFactoryForRouter public immutable ripa;
    ILaunchFactory public immutable launch;
    address public immutable weth;

    address[] public allRouters;
    mapping(address => bool) public isRouter;

    event RouterCreated(address indexed router, address indexed creator);

    constructor(IRipaFactoryForRouter ripa_, ILaunchFactory launch_, address weth_) {
        ripa = ripa_;
        launch = launch_;
        weth = weth_;
    }

    function routerCount() external view returns (uint256) {
        return allRouters.length;
    }

    /// @notice A router whose creator is `creator` (the caller passes itself, or the wallet that will launch).
    function create(address creator) external returns (address router) {
        router = address(new RipaFeeRouter(ripa, launch, creator, weth));
        allRouters.push(router);
        isRouter[router] = true;
        emit RouterCreated(router, creator);
    }
}
