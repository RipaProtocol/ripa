// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {V4Env} from "./utils/V4Env.sol";
import {PoolKey} from "v4-core/types/PoolKey.sol";
import {IHooks} from "v4-core/interfaces/IHooks.sol";
import {Currency} from "v4-core/types/Currency.sol";
import {RipaVault} from "../src/vaults/RipaVault.sol";
import {RipaVaultV4} from "../src/vaults/RipaVaultV4.sol";
import {RipaFactory} from "../src/vaults/RipaFactory.sol";
import {RipaRules} from "../src/libraries/RipaRules.sol";

contract VaultV4Test is V4Env {
    RipaVaultV4 vault;
    RipaVaultV4 ethVault;
    address alice = makeAddr("alice");
    address keeper = makeAddr("keeper");

    function setUp() public {
        setUpV4();
        vault = RipaVaultV4(payable(factory.createV4(key, 2)));
        ethVault = RipaVaultV4(payable(factory.createV4(ethKey, 0)));
        tA.mint(alice, 1e24);
        tB.mint(alice, 1e24);
        vm.deal(alice, 1e24);
        vm.startPrank(alice);
        tA.approve(address(vault), type(uint256).max);
        tB.approve(address(vault), type(uint256).max);
        tB.approve(address(ethVault), type(uint256).max);
        vm.stopPrank();
        _age(13 hours);
    }

    /// @dev Time passes with a reading every five minutes and a little trading.
    function _age(uint256 secs) internal {
        for (uint256 t; t < secs; t += 300) {
            vm.warp(vm.getBlockTimestamp() + 300);
            swapIn(key, t % 600 == 0, 1e17, 0);
            vault.record();
            ethVault.record();
        }
    }

    function test_depositAndWithdrawErc20Pool() public {
        vm.prank(alice);
        uint256 s = vault.deposit(1000e18, 1000e18, 1, alice);
        assertGt(vault.liquidity(), 0);
        vm.prank(alice);
        (uint256 o0, uint256 o1) = vault.withdraw(s, 0, 0, alice, alice);
        assertApproxEqRel(o0 + o1, 2000e18, 0.002e18);
    }

    function test_nativeEthDepositAndWithdraw() public {
        vm.prank(alice);
        uint256 s = ethVault.deposit{value: 500e18}(500e18, 500e18, 1, alice);
        assertGt(s, 0);
        assertGt(ethVault.liquidity(), 0);
        uint256 e = alice.balance;
        vm.prank(alice);
        (uint256 o0,) = ethVault.withdraw(s, 0, 0, alice, alice);
        assertEq(alice.balance - e, o0);
        assertGt(o0, 490e18);
    }

    function test_nativeDepositMustSendTheEth() public {
        vm.prank(alice);
        vm.expectRevert(RipaVault.WrongValue.selector);
        ethVault.deposit{value: 1e18}(2e18, 0, 0, alice);
        vm.prank(alice);
        vm.expectRevert(RipaVault.WrongValue.selector);
        vault.deposit{value: 1e18}(1e18, 0, 0, alice);
    }

    function test_oneTokenDepositIntoNativePool() public {
        vm.prank(alice);
        ethVault.deposit(0, 1000e18, 1, alice);
        (uint256 a0, uint256 a1) = ethVault.amountsOf(alice);
        assertGt(a0, 400e18);
        assertApproxEqRel(a0 + a1, 1000e18, 0.01e18);
    }

    function test_recordStepsAtMostMaxStep() public {
        (, int24 before,) = vault.readings(vault.readingIndex());
        // a push of 3,000 ticks, recorded once: the reading moves 200 at most
        vm.warp(vm.getBlockTimestamp() + 300);
        pushTo(key, 3000);
        vault.record();
        (, int24 t,) = vault.readings(vault.readingIndex());
        assertEq(t, before + RipaVaultV4(payable(address(vault))).MAX_STEP());
        // a deposit is refused while the price is far from the record
        vm.prank(alice);
        vm.expectRevert();
        vault.deposit(1e18, 1e18, 0, alice);
    }

    function test_followRebalancesWhenThePriceDriftsAQuarter() public {
        vm.prank(alice);
        vault.deposit(1000e18, 1000e18, 1, alice);
        int24 width = vault.upper() - vault.lower();
        // drift a little over a quarter of the width and hold it for an hour so the record follows
        int24 target = vault.lower() + width / 2 + width / 4 + 60;
        for (uint256 i; i < 14; i++) {
            vm.warp(vm.getBlockTimestamp() + 300);
            pushTo(key, target);
            vault.record();
        }
        (uint8 reason,,,,,,) = vault.readiness();
        assertEq(reason, 0);
        vm.prank(keeper);
        vault.rebalance();
        int24 mid = vault.lower() + (vault.upper() - vault.lower()) / 2;
        assertLt(mid > target ? mid - target : target - mid, 200);
    }

    function test_hookThatCanTouchLiquidityIsRefused() public {
        // a hook address with the before-remove-liquidity bit set
        PoolKey memory k = PoolKey(Currency.wrap(address(tA)), Currency.wrap(address(tB)), 3000, 60, IHooks(address(uint160(1 << 9))));
        vm.expectRevert();
        factory.createV4(k, 0);
        // a pool nobody initialized
        PoolKey memory k2 = PoolKey(Currency.wrap(address(tA)), Currency.wrap(address(tB)), 500, 10, IHooks(address(0)));
        vm.expectRevert(RipaFactory.NotAPool.selector);
        factory.createV4(k2, 0);
    }

    function test_strangersCannotSendEthToTheVault() public {
        vm.prank(alice);
        (bool ok,) = address(ethVault).call{value: 1 ether}("");
        assertFalse(ok);
    }
}
