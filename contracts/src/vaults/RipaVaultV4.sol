// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {ERC20} from "solmate/src/tokens/ERC20.sol";
import {SafeTransferLib} from "solmate/src/utils/SafeTransferLib.sol";
import {IPoolManager} from "v4-core/interfaces/IPoolManager.sol";
import {IHooks} from "v4-core/interfaces/IHooks.sol";
import {IUnlockCallback} from "v4-core/interfaces/callback/IUnlockCallback.sol";
import {PoolKey} from "v4-core/types/PoolKey.sol";
import {PoolId, PoolIdLibrary} from "v4-core/types/PoolId.sol";
import {Currency} from "v4-core/types/Currency.sol";
import {BalanceDelta} from "v4-core/types/BalanceDelta.sol";
import {StateLibrary} from "v4-core/libraries/StateLibrary.sol";
import {ModifyLiquidityParams, SwapParams} from "v4-core/types/PoolOperation.sol";
import {RipaVault} from "./RipaVault.sol";

/// @title RipaVaultV4
/// @notice A Ripa vault on a Uniswap v4 pool. A v4 pool keeps no price record of its own, so the vault keeps one: a
///         reading of the price at most every RECORD_GAP seconds, written by every deposit, withdrawal, rebalance and
///         compound and by anyone through record(). A reading may move at most MAX_STEP ticks from the one before, so
///         a price pushed for a moment moves the record by a step at most, and the 30 minute average needs many
///         separate pushes held across blocks to move far. Native ETH is supported as token0.
contract RipaVaultV4 is RipaVault, IUnlockCallback {
    using SafeTransferLib for ERC20;
    using PoolIdLibrary for PoolKey;
    using StateLibrary for IPoolManager;

    uint32 public constant RECORD_GAP = 5 minutes;
    int24 public constant MAX_STEP = 200;
    uint256 public constant RECORD_SIZE = 160;

    IPoolManager public immutable poolManager;
    Currency public immutable currency0;
    Currency public immutable currency1;
    uint24 public immutable fee;
    address public immutable hooks;
    bytes32 public immutable poolId;

    struct Reading {
        uint32 time;
        int24 tick;
        int56 cum;
    }

    Reading[160] public readings;
    uint16 public readingIndex;
    uint16 public readingCount;

    uint8 private constant OP_ADD = 1;
    uint8 private constant OP_REMOVE = 2;
    uint8 private constant OP_COLLECT = 3;
    uint8 private constant OP_SWAP = 4;

    error NotPoolManager();
    error NotInitialized();
    error OldRecord();

    constructor(address factory_, IPoolManager manager_, PoolKey memory key_, uint8 presetId_, address depositor_, string memory name_, string memory symbol_)
        RipaVault(factory_, Currency.unwrap(key_.currency0), Currency.unwrap(key_.currency1), key_.tickSpacing, presetId_, depositor_, name_, symbol_)
    {
        poolManager = manager_;
        currency0 = key_.currency0;
        currency1 = key_.currency1;
        fee = key_.fee;
        hooks = address(key_.hooks);
        poolId = PoolId.unwrap(key_.toId());
        (uint160 sqrtP, int24 tick,,) = manager_.getSlot0(key_.toId());
        if (sqrtP == 0) revert NotInitialized();
        readings[0] = Reading(uint32(block.timestamp), tick, 0);
        readingCount = 1;
    }

    receive() external payable {
        if (msg.sender != address(poolManager)) revert NotPoolManager();
    }

    function poolKey() public view returns (PoolKey memory k) {
        k.currency0 = currency0;
        k.currency1 = currency1;
        k.fee = fee;
        k.tickSpacing = tickSpacing;
        k.hooks = IHooks(hooks);
    }

    // ------------------------------------------------------------------ price record

    /// @notice Write a reading of the price now (at most one every RECORD_GAP). Anyone may call it.
    function record() external {
        _record();
    }

    function _record() internal override {
        Reading memory last = readings[readingIndex];
        uint32 now_ = uint32(block.timestamp);
        if (now_ < last.time + RECORD_GAP) return;
        (, int24 tick) = _spot();
        int24 t = tick;
        if (t > last.tick + MAX_STEP) t = last.tick + MAX_STEP;
        if (t < last.tick - MAX_STEP) t = last.tick - MAX_STEP;
        uint16 next = uint16((uint256(readingIndex) + 1) % RECORD_SIZE);
        readings[next] = Reading(now_, t, last.cum + int56(last.tick) * int56(uint56(now_ - last.time)));
        readingIndex = next;
        if (readingCount < RECORD_SIZE) readingCount++;
    }

    function _oldest() internal view returns (Reading memory) {
        if (readingCount < RECORD_SIZE) return readings[0];
        return readings[(uint256(readingIndex) + 1) % RECORD_SIZE];
    }

    function _recordAge() internal view override returns (uint32) {
        return uint32(block.timestamp) - _oldest().time;
    }

    /// @dev The cumulative tick at `target`: each reading's tick holds from its time until the next reading, and the
    ///      newest one holds until now (never the price now, which may be pushed for this very block).
    function _cumAt(uint32 target) internal view returns (int56) {
        uint256 n = readingCount;
        uint256 start = n < RECORD_SIZE ? 0 : (uint256(readingIndex) + 1) % RECORD_SIZE;
        Reading memory first = readings[start];
        if (target < first.time) revert OldRecord();
        // newest first: the record is short and reads are views
        for (uint256 k; k < n; k++) {
            uint256 i = (uint256(readingIndex) + RECORD_SIZE - k) % RECORD_SIZE;
            Reading memory r = readings[i];
            if (r.time <= target) return r.cum + int56(r.tick) * int56(uint56(target - r.time));
        }
        revert OldRecord();
    }

    function _observe(uint32[] memory secondsAgos) internal view override returns (int56[] memory c) {
        c = new int56[](secondsAgos.length);
        uint32 now_ = uint32(block.timestamp);
        for (uint256 i; i < secondsAgos.length; i++) {
            c[i] = _cumAt(now_ - secondsAgos[i]);
        }
    }

    // ------------------------------------------------------------------ the pool

    function _spot() internal view override returns (uint160 sqrtPriceX96, int24 tick) {
        (sqrtPriceX96, tick,,) = poolManager.getSlot0(PoolId.wrap(poolId));
    }

    function _balance(address token) internal view override returns (uint256) {
        if (token == address(0)) return address(this).balance - _unpulled;
        return ERC20(token).balanceOf(address(this));
    }

    function _send(address token, address to, uint256 amount) internal override {
        if (amount == 0) return;
        if (token == address(0)) SafeTransferLib.safeTransferETH(to, amount);
        else ERC20(token).safeTransfer(to, amount);
    }

    function _pullIn(address token, uint256 amount) internal override returns (uint256) {
        if (token == address(0)) {
            if (msg.value != amount) revert WrongValue();
            _unpulled = 0;
            return amount;
        }
        return _pull(token, amount);
    }

    function _add(int24 l, int24 u, uint128 liq) internal override {
        poolManager.unlock(abi.encode(OP_ADD, l, u, int256(uint256(liq)), false, uint256(0), uint160(0)));
    }

    function _remove(int24 l, int24 u, uint128 liq) internal override returns (uint256 amount0, uint256 amount1) {
        bytes memory r = poolManager.unlock(abi.encode(OP_REMOVE, l, u, -int256(uint256(liq)), false, uint256(0), uint160(0)));
        (amount0, amount1) = abi.decode(r, (uint256, uint256));
    }

    function _collect(int24 l, int24 u) internal override returns (uint256 fees0, uint256 fees1) {
        bytes memory r = poolManager.unlock(abi.encode(OP_COLLECT, l, u, int256(0), false, uint256(0), uint160(0)));
        (fees0, fees1) = abi.decode(r, (uint256, uint256));
    }

    function _swap(bool zeroForOne, uint256 amountIn, uint160 limit) internal override returns (uint256 spent, uint256 got) {
        if (amountIn == 0) return (0, 0);
        (uint160 sqrtP,) = _spot();
        if (zeroForOne ? limit >= sqrtP : limit <= sqrtP) return (0, 0);
        bytes memory r = poolManager.unlock(abi.encode(OP_SWAP, int24(0), int24(0), int256(0), zeroForOne, amountIn, limit));
        (spent, got) = abi.decode(r, (uint256, uint256));
    }

    function unlockCallback(bytes calldata data) external returns (bytes memory) {
        if (msg.sender != address(poolManager)) revert NotPoolManager();
        (uint8 op, int24 l, int24 u, int256 liqDelta, bool zeroForOne, uint256 amountIn, uint160 limit) =
            abi.decode(data, (uint8, int24, int24, int256, bool, uint256, uint160));
        PoolKey memory key = poolKey();
        if (op == OP_SWAP) {
            BalanceDelta d = poolManager.swap(key, SwapParams(zeroForOne, -int256(amountIn), limit), "");
            (int128 a0, int128 a1) = (d.amount0(), d.amount1());
            _settleDelta(a0, a1);
            if (zeroForOne) return abi.encode(uint256(uint128(-a0)), a1 > 0 ? uint256(uint128(a1)) : 0);
            return abi.encode(uint256(uint128(-a1)), a0 > 0 ? uint256(uint128(a0)) : 0);
        }
        (BalanceDelta delta,) = poolManager.modifyLiquidity(key, ModifyLiquidityParams(l, u, liqDelta, bytes32(0)), "");
        (int128 d0, int128 d1) = (delta.amount0(), delta.amount1());
        _settleDelta(d0, d1);
        return abi.encode(d0 > 0 ? uint256(uint128(d0)) : 0, d1 > 0 ? uint256(uint128(d1)) : 0);
    }

    /// @dev Pays what the vault owes the pool manager and takes what it is owed.
    function _settleDelta(int128 d0, int128 d1) internal {
        if (d0 < 0) _pay(currency0, uint256(uint128(-d0)));
        if (d1 < 0) _pay(currency1, uint256(uint128(-d1)));
        if (d0 > 0) poolManager.take(currency0, address(this), uint256(uint128(d0)));
        if (d1 > 0) poolManager.take(currency1, address(this), uint256(uint128(d1)));
    }

    function _pay(Currency c, uint256 amount) internal {
        if (c.isAddressZero()) {
            poolManager.settle{value: amount}();
        } else {
            poolManager.sync(c);
            ERC20(Currency.unwrap(c)).safeTransfer(address(poolManager), amount);
            poolManager.settle();
        }
    }
}
