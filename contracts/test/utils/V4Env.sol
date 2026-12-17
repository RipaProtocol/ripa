// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Test} from "forge-std/Test.sol";
import {PoolManager} from "v4-core/PoolManager.sol";
import {IPoolManager} from "v4-core/interfaces/IPoolManager.sol";
import {IHooks} from "v4-core/interfaces/IHooks.sol";
import {PoolKey} from "v4-core/types/PoolKey.sol";
import {PoolIdLibrary} from "v4-core/types/PoolId.sol";
import {Currency} from "v4-core/types/Currency.sol";
import {TickMath} from "v4-core/libraries/TickMath.sol";
import {StateLibrary} from "v4-core/libraries/StateLibrary.sol";
import {ModifyLiquidityParams, SwapParams} from "v4-core/types/PoolOperation.sol";
import {PoolModifyLiquidityTest} from "v4-core/test/PoolModifyLiquidityTest.sol";
import {PoolSwapTest} from "v4-core/test/PoolSwapTest.sol";
import {IUniswapV3Factory} from "../../src/interfaces/IUniswapV3.sol";
import {RipaFactory} from "../../src/vaults/RipaFactory.sol";
import {RipaV3Deployer, RipaV4Deployer} from "../../src/vaults/RipaDeployers.sol";
import {MockToken} from "../mocks/Mocks.sol";

/// @notice A local Uniswap v4 pool manager with two pools: two test tokens, and native ETH against a test token, each
///         with deep liquidity around tick 0, and the Ripa factory on top.
abstract contract V4Env is Test {
    using PoolIdLibrary for PoolKey;
    using StateLibrary for IPoolManager;

    PoolManager manager;
    RipaFactory factory;
    PoolModifyLiquidityTest liq;
    PoolSwapTest router;
    MockToken tA;
    MockToken tB;
    PoolKey key;
    PoolKey ethKey;
    address guardian = makeAddr("guardian");

    function setUpV4() internal {
        vm.warp(1_800_000_000);
        manager = new PoolManager(address(this));
        uint64 n = vm.getNonce(address(this));
        address predicted = vm.computeCreateAddress(address(this), n + 2);
        RipaV3Deployer d3 = new RipaV3Deployer(predicted);
        RipaV4Deployer d4 = new RipaV4Deployer(predicted);
        factory = new RipaFactory(guardian, IUniswapV3Factory(address(0xdead)), manager, d3, d4);
        liq = new PoolModifyLiquidityTest(manager);
        router = new PoolSwapTest(manager);
        MockToken x = new MockToken("TKA", 18);
        MockToken y = new MockToken("TKB", 18);
        (tA, tB) = address(x) < address(y) ? (x, y) : (y, x);
        tA.mint(address(this), 1e30);
        tB.mint(address(this), 1e30);
        tA.approve(address(liq), type(uint256).max);
        tB.approve(address(liq), type(uint256).max);
        tA.approve(address(router), type(uint256).max);
        tB.approve(address(router), type(uint256).max);
        key = PoolKey(Currency.wrap(address(tA)), Currency.wrap(address(tB)), 3000, 60, IHooks(address(0)));
        manager.initialize(key, TickMath.getSqrtPriceAtTick(0));
        liq.modifyLiquidity(key, ModifyLiquidityParams(-6000, 6000, 1e24, 0), "");
        ethKey = PoolKey(Currency.wrap(address(0)), Currency.wrap(address(tB)), 3000, 60, IHooks(address(0)));
        manager.initialize(ethKey, TickMath.getSqrtPriceAtTick(0));
        vm.deal(address(this), 1e27);
        liq.modifyLiquidity{value: 1e26}(ethKey, ModifyLiquidityParams(-6000, 6000, 1e24, 0), "");
    }

    function swapIn(PoolKey memory k, bool zeroForOne, uint256 amountIn, uint160 limit) internal {
        if (limit == 0) limit = zeroForOne ? TickMath.MIN_SQRT_PRICE + 1 : TickMath.MAX_SQRT_PRICE - 1;
        uint256 v = zeroForOne && Currency.unwrap(k.currency0) == address(0) ? amountIn : 0;
        router.swap{value: v}(k, SwapParams(zeroForOne, -int256(amountIn), limit), PoolSwapTest.TestSettings(false, false), "");
    }

    function tickOf(PoolKey memory k) internal view returns (int24 t) {
        (, t,,) = IPoolManager(address(manager)).getSlot0(k.toId());
    }

    function pushTo(PoolKey memory k, int24 target) internal {
        int24 t = tickOf(k);
        if (t == target) return;
        swapIn(k, target < t, 1e27, TickMath.getSqrtPriceAtTick(target));
    }

    receive() external payable {}
}
