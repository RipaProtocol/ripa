// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {V3Env} from "./utils/V3Env.sol";
import {RipaVault} from "../src/vaults/RipaVault.sol";
import {RipaVaultV3} from "../src/vaults/RipaVaultV3.sol";
import {RipaFactory} from "../src/vaults/RipaFactory.sol";
import {RipaRules} from "../src/libraries/RipaRules.sol";
import {MockToken} from "./mocks/Mocks.sol";

contract VaultV3Test is V3Env {
    RipaVaultV3 vault;
    address alice = makeAddr("alice");
    address bob = makeAddr("bob");
    address keeper = makeAddr("keeper");

    function setUp() public {
        setUpV3();
        history(13);
        vault = RipaVaultV3(factory.createV3(address(pool), 0));
        for (uint256 i; i < 3; i++) {
            address w = i == 0 ? alice : i == 1 ? bob : keeper;
            tA.mint(w, 1e24);
            tB.mint(w, 1e24);
            vm.startPrank(w);
            tA.approve(address(vault), type(uint256).max);
            tB.approve(address(vault), type(uint256).max);
            vm.stopPrank();
        }
    }

    function _value(uint256 a0, uint256 a1) internal pure returns (uint256) {
        return a0 + a1; // the pool sits at about 1:1
    }

    function test_depositBothTokensPlacesTheRange() public {
        vm.prank(alice);
        uint256 shares = vault.deposit(1000e18, 1000e18, 1, alice);
        assertGt(shares, 0);
        assertEq(vault.balanceOf(alice), shares);
        assertGt(vault.liquidity(), 0);
        assertLt(vault.lower(), tick());
        assertGt(vault.upper(), tick());
        (uint256 t0, uint256 t1) = vault.totalAmounts();
        assertApproxEqRel(_value(t0, t1), 2000e18, 0.002e18);
        assertEq(vault.name(), string.concat("Ripa ", tA.symbol(), "/", tB.symbol(), " Wide"));
    }

    function test_depositOneTokenSwapsIntoTheRange() public {
        vm.prank(alice);
        vault.deposit(2000e18, 0, 1, alice);
        (uint256 a0, uint256 a1) = vault.amountsOf(alice);
        assertGt(a1, 900e18, "about half was swapped into token1");
        assertApproxEqRel(_value(a0, a1), 2000e18, 0.01e18);
        // most of it works in the range, little is left idle
        assertLt(tA.balanceOf(address(vault)) + tB.balanceOf(address(vault)), 20e18);
    }

    function test_withdrawReturnsTheShareInBothTokens() public {
        vm.prank(alice);
        uint256 s = vault.deposit(1000e18, 1000e18, 1, alice);
        vm.prank(bob);
        vault.deposit(500e18, 500e18, 1, bob);
        uint256 b0 = tA.balanceOf(alice);
        uint256 b1 = tB.balanceOf(alice);
        vm.prank(alice);
        (uint256 o0, uint256 o1) = vault.withdraw(s, 0, 0, alice, alice);
        assertEq(tA.balanceOf(alice) - b0, o0);
        assertEq(tB.balanceOf(alice) - b1, o1);
        assertApproxEqRel(o0 + o1, 2000e18, 0.002e18);
        assertEq(vault.balanceOf(alice), 0);
    }

    function test_withdrawOneToken() public {
        vm.prank(alice);
        uint256 s = vault.deposit(1000e18, 1000e18, 1, alice);
        uint256 b1 = tB.balanceOf(alice);
        vm.prank(alice);
        uint256 out = vault.withdrawOne(s, false, 1900e18, alice, alice);
        assertEq(tB.balanceOf(alice) - b1, out);
        assertApproxEqRel(out, 2000e18, 0.01e18);
    }

    function test_onlyTheOwnerOrApprovedCanWithdraw() public {
        vm.prank(alice);
        uint256 s = vault.deposit(1000e18, 1000e18, 1, alice);
        vm.prank(bob);
        vm.expectRevert();
        vault.withdraw(s, 0, 0, bob, alice);
        vm.prank(alice);
        vault.approve(bob, s / 2);
        vm.prank(bob);
        vault.withdraw(s / 2, 0, 0, bob, alice);
        assertEq(vault.balanceOf(alice), s - s / 2);
        vm.prank(bob);
        vm.expectRevert();
        vault.withdraw(1, 0, 0, bob, alice);
    }

    function test_guardianPausesDepositsOnlyAndWithdrawalsStillWork() public {
        vm.prank(alice);
        uint256 s = vault.deposit(1000e18, 1000e18, 1, alice);
        vm.prank(bob);
        vm.expectRevert(RipaVault.NotGuardian.selector);
        vault.setDepositsPaused(true);
        vm.prank(guardian);
        vault.setDepositsPaused(true);
        vm.prank(bob);
        vm.expectRevert(RipaVault.Paused.selector);
        vault.deposit(1e18, 1e18, 0, bob);
        vm.prank(alice);
        vault.withdraw(s, 0, 0, alice, alice);
        assertEq(vault.totalSupply(), 0);
        // through the factory too
        address[] memory list = new address[](1);
        list[0] = address(vault);
        vm.prank(guardian);
        factory.setDepositsPaused(list, false);
        assertFalse(vault.depositsPaused());
    }

    function test_withdrawWorksWhileThePriceIsPushed() public {
        vm.prank(alice);
        uint256 s = vault.deposit(1000e18, 1000e18, 1, alice);
        push(3000);
        vm.prank(alice);
        vault.withdraw(s, 0, 0, alice, alice);
        assertEq(vault.balanceOf(alice), 0);
    }

    function test_depositRefusedWhenThePriceIsPushedAwayFromItsAverage() public {
        push(400);
        vm.prank(alice);
        vm.expectRevert();
        vault.deposit(1000e18, 1000e18, 1, alice);
    }

    function test_rebalanceOnlyWhenTheRulesSaySo() public {
        vm.prank(alice);
        vault.deposit(1000e18, 1000e18, 1, alice);
        vm.expectRevert(abi.encodeWithSelector(RipaVault.NotReady.selector, uint8(1)));
        vault.rebalance();
        int24 upper = vault.upper();
        // the price walks out of the range and stays there: the 30 minute average follows it
        for (int24 t = 100; t < upper + 300; t += 100) {
            push(t);
            vm.warp(vm.getBlockTimestamp() + 360);
            trader.swap(pool, true, 1e15, 0);
        }
        vm.warp(vm.getBlockTimestamp() + 1800);
        trader.swap(pool, true, 1e15, 0);
        (uint8 reason,,,,,,) = vault.readiness();
        assertEq(reason, 0, "ready");
        uint256 rb = vault.rebalances();
        vm.prank(keeper);
        (int24 l, int24 u) = vault.rebalance();
        assertEq(vault.rebalances(), rb + 1);
        assertLt(l, tick());
        assertGt(u, tick());
        // and not again straight away
        vm.expectRevert();
        vault.rebalance();
    }

    function test_rebalanceRefusedInsideASandwich() public {
        vm.prank(alice);
        vault.deposit(1000e18, 1000e18, 1, alice);
        int24 upper = vault.upper();
        // an attacker pushes the price out in the same block and asks for a rebalance
        push(upper + 500);
        vm.expectRevert();
        vault.rebalance();
    }

    function test_compoundAddsFeesAndTipsTheCaller() public {
        vm.prank(alice);
        vault.deposit(10_000e18, 10_000e18, 1, alice);
        for (uint256 i; i < 40; i++) trader.swap(pool, i % 2 == 0, 5_000e18, 0);
        vm.warp(vm.getBlockTimestamp() + 600);
        uint256 k0 = tA.balanceOf(keeper);
        uint128 liq = vault.liquidity();
        vm.prank(keeper);
        (uint256 f0, uint256 f1) = vault.compound();
        assertGt(f0 + f1, 0, "fees collected");
        assertEq(tA.balanceOf(keeper) - k0, (f0 * RipaRules.TIP_BPS) / 10_000, "tip is a share of fees");
        assertGt(vault.liquidity(), liq, "fees went back into the range");
        assertEq(vault.totalFees0(), f0);
    }

    function test_firstDepositInflationDoesNotPay() public {
        // the attacker makes the first tiny deposit and then sends tokens straight to the vault
        vm.prank(bob);
        vault.deposit(1e6, 1e6, 1, bob);
        vm.prank(bob);
        tA.transfer(address(vault), 1000e18);
        vm.prank(alice);
        uint256 s = vault.deposit(1000e18, 1000e18, 1, alice);
        assertGt(s, 0);
        vm.prank(alice);
        (uint256 o0, uint256 o1) = vault.withdraw(s, 0, 0, alice, alice);
        // alice keeps nearly all she put in; the attacker lost what it donated
        assertGt(o0 + o1, 1990e18);
    }

    function test_factoryOpensOneVaultPerPoolAndPreset() public {
        vm.expectRevert(abi.encodeWithSelector(RipaFactory.Exists.selector, address(vault)));
        factory.createV3(address(pool), 0);
        vm.expectRevert(RipaFactory.BadPreset.selector);
        factory.createV3(address(pool), 5);
        address tight = factory.createV3(address(pool), 1);
        assertTrue(factory.isVault(tight));
        assertEq(factory.vaultCount(), 2);
    }

    function test_factoryRefusesAContractThatIsNotAUniswapPool() public {
        FakePool f = new FakePool(address(tA), address(tB));
        vm.expectRevert(RipaFactory.NotAPool.selector);
        factory.createV3(address(f), 0);
        vm.expectRevert(RipaFactory.NotAPool.selector);
        factory.createV3(makeAddr("nothing"), 0);
    }

    function test_feeVaultTakesDepositsFromItsRouterOnly() public {
        address fv = factory.createFeeVaultV3(address(pool));
        RipaVaultV3 v = RipaVaultV3(fv);
        assertEq(v.depositor(), address(this));
        vm.prank(alice);
        vm.expectRevert(RipaVault.NotDepositor.selector);
        v.deposit(1e18, 0, 0, alice);
        tA.mint(address(this), 10e18);
        tA.approve(fv, 10e18);
        v.deposit(10e18, 0, 1, address(this));
        // token0 only: placed on one side, above the price, no swap
        assertEq(v.side(), RipaRules.ABOVE);
        assertGt(v.lower(), tick());
    }

    function test_guardianHandsOverInTwoSteps() public {
        address next = makeAddr("next");
        vm.prank(alice);
        vm.expectRevert(RipaFactory.NotGuardian.selector);
        factory.proposeGuardian(next);
        vm.prank(guardian);
        factory.proposeGuardian(next);
        vm.prank(next);
        factory.acceptGuardian();
        assertEq(factory.guardian(), next);
        assertEq(vault.guardian(), next);
    }

    function testFuzz_depositThenWithdrawNeverPaysMoreThanPutIn(uint96 a, uint96 b) public {
        uint256 x = bound(uint256(a), 1e12, 1e23);
        uint256 y = bound(uint256(b), 1e12, 1e23);
        vm.prank(bob);
        vault.deposit(5_000e18, 5_000e18, 1, bob);
        vm.prank(alice);
        uint256 s = vault.deposit(x, y, 1, alice);
        vm.prank(alice);
        (uint256 o0, uint256 o1) = vault.withdraw(s, 0, 0, alice, alice);
        assertLe(o0 + o1, x + y + 2, "no free value from a round trip");
        // bob is not worse off by more than rounding
        (uint256 b0, uint256 b1) = vault.amountsOf(bob);
        assertGe(b0 + b1 + 1e15, 10_000e18 - 10_000e18 / 500);
    }
}

contract FakePool {
    address public token0;
    address public token1;
    uint24 public fee = 3000;

    constructor(address a, address b) {
        token0 = a;
        token1 = b;
    }
}
