// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {ERC20} from "solmate/src/tokens/ERC20.sol";
import {SafeTransferLib} from "solmate/src/utils/SafeTransferLib.sol";
import {RipaVault} from "./RipaVault.sol";
import {IUniswapV3Pool} from "../interfaces/IUniswapV3.sol";

/// @title RipaVaultV3
/// @notice A Ripa vault on a Uniswap v3 pool. The price record is the pool's own oracle (observe), which every swap in
///         the pool writes, so an average over 30 minutes costs a manipulator 30 minutes of holding the price.
contract RipaVaultV3 is RipaVault {
    using SafeTransferLib for ERC20;

    IUniswapV3Pool public immutable pool;

    error NotPool();

    constructor(address factory_, IUniswapV3Pool pool_, uint8 presetId_, address depositor_, string memory name_, string memory symbol_)
        RipaVault(factory_, pool_.token0(), pool_.token1(), pool_.tickSpacing(), presetId_, depositor_, name_, symbol_)
    {
        pool = pool_;
    }

    function _spot() internal view override returns (uint160 sqrtPriceX96, int24 tick) {
        (sqrtPriceX96, tick,,,,,) = pool.slot0();
    }

    function _observe(uint32[] memory secondsAgos) internal view override returns (int56[] memory c) {
        (c,) = pool.observe(secondsAgos);
    }

    function _recordAge() internal view override returns (uint32) {
        (,, uint16 index, uint16 card,,,) = pool.slot0();
        if (card == 0) return 0;
        (uint32 ts,,, bool init) = pool.observations((uint256(index) + 1) % card);
        if (!init) (ts,,,) = pool.observations(0);
        return uint32(block.timestamp) - ts;
    }

    function _add(int24 l, int24 u, uint128 liq) internal override {
        pool.mint(address(this), l, u, liq, "");
    }

    function _remove(int24 l, int24 u, uint128 liq) internal override returns (uint256 amount0, uint256 amount1) {
        (uint256 owed0, uint256 owed1) = pool.burn(l, u, liq);
        (uint128 c0, uint128 c1) = pool.collect(address(this), l, u, uint128(owed0), uint128(owed1));
        return (c0, c1);
    }

    function _collect(int24 l, int24 u) internal override returns (uint256 fees0, uint256 fees1) {
        pool.burn(l, u, 0);
        (uint128 c0, uint128 c1) = pool.collect(address(this), l, u, type(uint128).max, type(uint128).max);
        return (c0, c1);
    }

    function _swap(bool zeroForOne, uint256 amountIn, uint160 limit) internal override returns (uint256 spent, uint256 got) {
        if (amountIn == 0) return (0, 0);
        (uint160 sqrtP,) = _spot();
        // a limit on the wrong side of the price would make the pool revert: then there is nothing to swap
        if (zeroForOne ? limit >= sqrtP : limit <= sqrtP) return (0, 0);
        (int256 d0, int256 d1) = pool.swap(address(this), zeroForOne, int256(amountIn), limit, "");
        if (zeroForOne) {
            spent = uint256(d0);
            got = uint256(-d1);
        } else {
            spent = uint256(d1);
            got = uint256(-d0);
        }
    }

    function uniswapV3MintCallback(uint256 owed0, uint256 owed1, bytes calldata) external {
        if (msg.sender != address(pool)) revert NotPool();
        if (owed0 > 0) ERC20(token0).safeTransfer(msg.sender, owed0);
        if (owed1 > 0) ERC20(token1).safeTransfer(msg.sender, owed1);
    }

    function uniswapV3SwapCallback(int256 d0, int256 d1, bytes calldata) external {
        if (msg.sender != address(pool)) revert NotPool();
        if (d0 > 0) ERC20(token0).safeTransfer(msg.sender, uint256(d0));
        if (d1 > 0) ERC20(token1).safeTransfer(msg.sender, uint256(d1));
    }
}
