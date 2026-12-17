// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {ForkBase} from "./ForkBase.sol";
import {RipaFactory} from "../../src/vaults/RipaFactory.sol";
import {RipaVaultV3} from "../../src/vaults/RipaVaultV3.sol";
import {RipaVault} from "../../src/vaults/RipaVault.sol";
import {IUniswapV3Pool} from "../../src/interfaces/IUniswapV3.sol";
import {V3Actor} from "../utils/V3Env.sol";
import {MockToken} from "../mocks/Mocks.sol";

interface IERC20x {
    function balanceOf(address) external view returns (uint256);
    function approve(address, uint256) external returns (bool);
    function transfer(address, uint256) external returns (bool);
}

interface IWETHx {
    function deposit() external payable;
}

/// @notice A vault on the real NVDA/USDG pool, nothing seeded: a fresh wallet buys USDG with ETH through the real
///         WETH/USDG pool, opens the vault, deposits USDG alone, and takes it out again; the price record is the
///         pool's own.
contract VaultForkTest is ForkBase {
    function test_realPoolOpenDepositWithdraw() public {
        if (!_fork()) return;
        RipaFactory f = _ripa(makeAddr("guardian"));
        address me = makeAddr("fresh wallet");
        vm.deal(me, 10 ether);
        // ETH to WETH to USDG through the real pool, as a wallet would through a router
        V3Actor swapper = new V3Actor();
        vm.prank(me);
        IWETHx(WETH).deposit{value: 2 ether}();
        vm.prank(me);
        IERC20x(WETH).transfer(address(swapper), 2 ether);
        IUniswapV3Pool wu = IUniswapV3Pool(WETH_USDG_100);
        bool wethIs0 = wu.token0() == WETH;
        swapper.swap(wu, wethIs0, 2 ether, 0);
        uint256 usdg = IERC20x(USDG).balanceOf(address(swapper));
        assertGt(usdg, 1000e6, "two ETH buys more than 1,000 USDG");
        vm.prank(address(swapper));
        IERC20x(USDG).transfer(me, usdg);

        // the vault does not exist yet: the first depositor opens it
        vm.prank(me);
        RipaVaultV3 v = RipaVaultV3(f.createV3(NVDA_USDG_500, 0));
        IUniswapV3Pool pool = IUniswapV3Pool(NVDA_USDG_500);
        bool usdgIs0 = pool.token0() == USDG;
        vm.startPrank(me);
        IERC20x(USDG).approve(address(v), usdg);
        uint256 s = v.deposit(usdgIs0 ? usdg : 0, usdgIs0 ? 0 : usdg, 1, me);
        vm.stopPrank();
        assertGt(s, 0);
        assertGt(v.liquidity(), 0);
        (uint8 reason,,,,,,) = v.readiness();
        assertEq(reason, 1, "freshly placed: in place");

        // withdraw everything, in USDG only
        vm.prank(me);
        uint256 out = v.withdrawOne(s, usdgIs0, 0, me, me);
        assertGt(out, (usdg * 98) / 100, "the round trip costs the swaps' fees and little else");
    }

    function test_lookalikeAndFakePoolsAreRefused() public {
        if (!_fork()) return;
        RipaFactory f = _ripa(makeAddr("guardian"));
        MockToken fake = new MockToken("USDG", 6);
        vm.expectRevert(RipaFactory.NotAPool.selector);
        f.createV3(address(fake), 0);
    }
}
