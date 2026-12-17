// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Test} from "forge-std/Test.sol";
import {V4Env} from "../utils/V4Env.sol";
import {PoolKey} from "v4-core/types/PoolKey.sol";
import {TickMath} from "v4-core/libraries/TickMath.sol";
import {SwapParams} from "v4-core/types/PoolOperation.sol";
import {PoolSwapTest} from "v4-core/test/PoolSwapTest.sol";
import {RipaVaultV4} from "../../src/vaults/RipaVaultV4.sol";
import {MockToken} from "../mocks/Mocks.sol";

/// @notice The same promises on a v4 vault holding native ETH: random deposits in ETH, the token or both, withdrawals,
///         price pushes, time, readings, rebalances and compounds, and a thief.
contract V4Handler is Test {
    RipaVaultV4 public vault;
    PoolSwapTest public router;
    MockToken public token;
    PoolKey key;
    address public thief = makeAddr("thief4");
    address[] public actors;
    uint256 public deposits;
    uint256 public withdrawals;

    constructor(RipaVaultV4 v, PoolSwapTest r, MockToken t, PoolKey memory k) {
        vault = v;
        router = r;
        token = t;
        key = k;
        for (uint256 i; i < 3; i++) {
            address w = makeAddr(string.concat("eth-actor", vm.toString(i)));
            actors.push(w);
            vm.deal(w, 1e24);
            t.mint(w, 1e24);
            vm.prank(w);
            t.approve(address(v), type(uint256).max);
        }
        vm.deal(address(this), 1e27);
        t.mint(address(this), 1e27);
        t.approve(address(r), type(uint256).max);
    }

    function actorCount() external view returns (uint256) {
        return actors.length;
    }

    function deposit(uint256 who, uint256 a, uint256 b) external {
        address w = actors[who % actors.length];
        a = bound(a, 0, 1e21);
        b = bound(b, 0, 1e21);
        if (a + b < 1e9) return;
        vm.prank(w);
        try vault.deposit{value: a}(a, b, 0, w) {
            deposits++;
        } catch {}
    }

    function withdraw(uint256 who, uint256 part, bool one) external {
        address w = actors[who % actors.length];
        uint256 s = vault.balanceOf(w);
        if (s == 0) return;
        part = bound(part, 1, s);
        vm.prank(w);
        if (one) {
            try vault.withdrawOne(part, true, 0, w, w) {} catch {
                vm.prank(w);
                vault.withdraw(part, 0, 0, w, w);
            }
        } else {
            vault.withdraw(part, 0, 0, w, w);
        }
    }

    function trade(bool zeroForOne, uint256 amount) external {
        amount = bound(amount, 1e15, 2e22);
        uint160 limit = zeroForOne ? TickMath.MIN_SQRT_PRICE + 1 : TickMath.MAX_SQRT_PRICE - 1;
        try router.swap{value: zeroForOne ? amount : 0}(key, SwapParams(zeroForOne, -int256(amount), limit), PoolSwapTest.TestSettings(false, false), "") {} catch {}
    }

    function wait(uint256 secs) external {
        vm.warp(vm.getBlockTimestamp() + bound(secs, 60, 2 hours));
        vault.record();
    }

    function keep(bool r) external {
        vm.prank(thief);
        if (r) {
            try vault.rebalance() {} catch {}
        } else {
            try vault.compound() {} catch {}
        }
    }

    function steal(uint256 who) external {
        address w = actors[who % actors.length];
        uint256 s = vault.balanceOf(w);
        if (s == 0) return;
        vm.prank(thief);
        try vault.withdraw(s, 0, 0, thief, w) {
            revert("a thief withdrew someone's shares");
        } catch {}
    }

    receive() external payable {}
}

contract VaultV4InvariantTest is V4Env {
    V4Handler handler;
    RipaVaultV4 vault;

    function setUp() public {
        setUpV4();
        vault = RipaVaultV4(payable(factory.createV4(ethKey, 2)));
        for (uint256 i; i < 13; i++) {
            vm.warp(vm.getBlockTimestamp() + 300);
            vault.record();
        }
        handler = new V4Handler(vault, router, tB, ethKey);
        for (uint256 i; i < handler.actorCount(); i++) handler.deposit(i, 100e18, 100e18);
        require(handler.deposits() == handler.actorCount(), "the starting deposits went in");
        targetContract(address(handler));
    }

    function invariant_sharesAddUp() public view {
        uint256 sum;
        for (uint256 i; i < handler.actorCount(); i++) sum += vault.balanceOf(handler.actors(i));
        assertEq(sum, vault.totalSupply());
        assertEq(vault.balanceOf(handler.thief()), 0);
    }

    function invariant_everyoneCanAlwaysWithdraw() public {
        uint256 snap = vm.snapshotState();
        for (uint256 i; i < handler.actorCount(); i++) {
            address w = handler.actors(i);
            uint256 s = vault.balanceOf(w);
            if (s == 0) continue;
            vm.prank(w);
            vault.withdraw(s, 0, 0, w, w);
        }
        assertEq(vault.totalSupply(), 0);
        assertEq(vault.liquidity(), 0);
        vm.revertToState(snap);
    }

    /// @notice The runs hold real positions (a handler whose every call failed would make the rest trivial).
    function afterInvariant() public view {
        assertGe(handler.deposits(), handler.actorCount());
    }
}
