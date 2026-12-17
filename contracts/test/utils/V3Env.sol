// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Test} from "forge-std/Test.sol";
import {TickMath} from "v4-core/libraries/TickMath.sol";
import {IUniswapV3Factory, IUniswapV3Pool} from "../../src/interfaces/IUniswapV3.sol";
import {RipaFactory} from "../../src/vaults/RipaFactory.sol";
import {RipaV3Deployer, RipaV4Deployer} from "../../src/vaults/RipaDeployers.sol";
import {IPoolManager} from "v4-core/interfaces/IPoolManager.sol";
import {PoolManager} from "v4-core/PoolManager.sol";
import {MockToken} from "../mocks/Mocks.sol";

/// @notice A trader and liquidity provider for a v3 pool, paying its callbacks from its own balance.
contract V3Actor {
    function mint(IUniswapV3Pool pool, int24 l, int24 u, uint128 liq) external {
        pool.mint(address(this), l, u, liq, "");
    }

    function swap(IUniswapV3Pool pool, bool zeroForOne, int256 amount, uint160 limit) external returns (int256, int256) {
        if (limit == 0) limit = zeroForOne ? TickMath.MIN_SQRT_PRICE + 1 : TickMath.MAX_SQRT_PRICE - 1;
        return pool.swap(address(this), zeroForOne, amount, limit, "");
    }

    function uniswapV3MintCallback(uint256 a0, uint256 a1, bytes calldata) external {
        IUniswapV3Pool p = IUniswapV3Pool(msg.sender);
        if (a0 > 0) MockToken(p.token0()).transfer(msg.sender, a0);
        if (a1 > 0) MockToken(p.token1()).transfer(msg.sender, a1);
    }

    function uniswapV3SwapCallback(int256 a0, int256 a1, bytes calldata) external {
        IUniswapV3Pool p = IUniswapV3Pool(msg.sender);
        if (a0 > 0) MockToken(p.token0()).transfer(msg.sender, uint256(a0));
        if (a1 > 0) MockToken(p.token1()).transfer(msg.sender, uint256(a1));
    }
}

/// @notice Uniswap v3 from its published bytecode (test/artifacts), a pool of two test tokens with deep liquidity
///         around tick 0, and the Ripa factory on top. `history` trades the pool back and forth over time so its
///         price record covers what a deposit or rebalance needs.
abstract contract V3Env is Test {
    IUniswapV3Factory v3f;
    IPoolManager manager;
    RipaFactory factory;
    MockToken tA;
    MockToken tB;
    IUniswapV3Pool pool;
    V3Actor lp;
    V3Actor trader;
    address guardian = makeAddr("guardian");

    function _deployV3Factory() internal returns (IUniswapV3Factory f) {
        bytes memory code = vm.parseBytes(vm.readFile("test/artifacts/UniswapV3Factory.hex"));
        address a;
        assembly {
            a := create(0, add(code, 0x20), mload(code))
        }
        require(a != address(0), "v3 factory");
        f = IUniswapV3Factory(a);
    }

    function _deployRipa(IUniswapV3Factory f, IPoolManager pm) internal returns (RipaFactory r) {
        uint64 n = vm.getNonce(address(this));
        address predicted = vm.computeCreateAddress(address(this), n + 2);
        RipaV3Deployer d3 = new RipaV3Deployer(predicted);
        RipaV4Deployer d4 = new RipaV4Deployer(predicted);
        r = new RipaFactory(guardian, f, pm, d3, d4);
        require(address(r) == predicted, "prediction");
    }

    function setUpV3() internal {
        vm.warp(1_800_000_000);
        v3f = _deployV3Factory();
        manager = new PoolManager(address(this));
        factory = _deployRipa(v3f, manager);
        MockToken x = new MockToken("TKA", 18);
        MockToken y = new MockToken("TKB", 18);
        (tA, tB) = address(x) < address(y) ? (x, y) : (y, x);
        pool = IUniswapV3Pool(v3f.getPool(address(tA), address(tB), 3000));
        if (address(pool) == address(0)) {
            (bool ok, bytes memory r) = address(v3f).call(abi.encodeWithSignature("createPool(address,address,uint24)", address(tA), address(tB), uint24(3000)));
            require(ok, "createPool");
            pool = IUniswapV3Pool(abi.decode(r, (address)));
        }
        pool.initialize(TickMath.getSqrtPriceAtTick(0));
        pool.increaseObservationCardinalityNext(300);
        lp = new V3Actor();
        trader = new V3Actor();
        tA.mint(address(lp), 1e30);
        tB.mint(address(lp), 1e30);
        tA.mint(address(trader), 1e30);
        tB.mint(address(trader), 1e30);
        // deep liquidity: about a million of each token within 10% of the price, and a thin full range
        lp.mint(pool, -6000, 6000, 1e25);
        lp.mint(pool, -887220, 887220, 1e22);
    }

    /// @dev Trades back and forth every five minutes for `hours`, ending where it began, so the price record covers it.
    function history(uint256 hours_) internal {
        for (uint256 i; i < hours_ * 12; i++) {
            vm.warp(vm.getBlockTimestamp() + 300);
            trader.swap(pool, i % 2 == 0, 1e18, 0);
        }
    }

    function tick() internal view returns (int24 t) {
        (, t,,,,,) = pool.slot0();
    }

    /// @dev Moves the price to about `target` with one swap.
    function push(int24 target) internal {
        int24 t = tick();
        if (target == t) return;
        trader.swap(pool, target < t, type(int256).max / 2, TickMath.getSqrtPriceAtTick(target));
    }
}
