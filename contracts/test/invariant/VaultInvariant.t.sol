// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Test} from "forge-std/Test.sol";
import {V3Env, V3Actor} from "../utils/V3Env.sol";
import {RipaVaultV3} from "../../src/vaults/RipaVaultV3.sol";
import {IUniswapV3Pool} from "../../src/interfaces/IUniswapV3.sol";
import {MockToken} from "../mocks/Mocks.sol";

/// @notice Random deposits, withdrawals, share transfers, trades that move the price, time passing, rebalances,
///         compounds, pauses, and a thief trying to take what is not its own.
contract VaultHandler is Test {
    RipaVaultV3 public vault;
    IUniswapV3Pool public pool;
    MockToken public t0;
    MockToken public t1;
    V3Actor public trader;
    address public guardian;
    address public thief = makeAddr("thief");
    address[] public actors;
    uint256 public deposits;
    uint256 public withdrawals;
    uint256 public tips0;
    uint256 public tips1;
    uint256 public thiefStart0;
    uint256 public thiefStart1;

    constructor(RipaVaultV3 v, IUniswapV3Pool p, MockToken a, MockToken b, V3Actor tr, address g) {
        vault = v;
        pool = p;
        t0 = a;
        t1 = b;
        trader = tr;
        guardian = g;
        for (uint256 i; i < 4; i++) {
            address w = makeAddr(string.concat("actor", vm.toString(i)));
            actors.push(w);
            a.mint(w, 1e26);
            b.mint(w, 1e26);
            vm.startPrank(w);
            a.approve(address(v), type(uint256).max);
            b.approve(address(v), type(uint256).max);
            vm.stopPrank();
        }
        thiefStart0 = a.balanceOf(thief);
        thiefStart1 = b.balanceOf(thief);
    }

    function actorCount() external view returns (uint256) {
        return actors.length;
    }

    function deposit(uint256 who, uint256 a, uint256 b) external {
        address w = actors[who % actors.length];
        a = bound(a, 0, 1e23);
        b = bound(b, 0, 1e23);
        if (a + b < 1e9) return;
        vm.prank(w);
        try vault.deposit(a, b, 0, w) {
            deposits++;
        } catch {}
    }

    function withdraw(uint256 who, uint256 part) external {
        address w = actors[who % actors.length];
        uint256 s = vault.balanceOf(w);
        if (s == 0) return;
        part = bound(part, 1, s);
        vm.prank(w);
        vault.withdraw(part, 0, 0, w, w);
        withdrawals++;
    }

    function transferShares(uint256 from, uint256 to, uint256 part) external {
        address a = actors[from % actors.length];
        address b = actors[to % actors.length];
        uint256 s = vault.balanceOf(a);
        if (s == 0) return;
        vm.prank(a);
        vault.transfer(b, bound(part, 0, s));
    }

    function trade(bool zeroForOne, uint256 amount) external {
        amount = bound(amount, 1e15, 3e23);
        try trader.swap(pool, zeroForOne, int256(amount), 0) {} catch {}
    }

    function wait(uint256 secs) external {
        vm.warp(vm.getBlockTimestamp() + bound(secs, 1, 3 hours));
        try trader.swap(pool, secs % 2 == 0, 1e15, 0) {} catch {}
    }

    function keep(bool rebalanceNotCompound) external {
        uint256 b0 = t0.balanceOf(thief);
        uint256 b1 = t1.balanceOf(thief);
        vm.prank(thief);
        if (rebalanceNotCompound) {
            try vault.rebalance() {} catch {}
        } else {
            try vault.compound() {} catch {}
        }
        tips0 += t0.balanceOf(thief) - b0;
        tips1 += t1.balanceOf(thief) - b1;
    }

    function steal(uint256 who) external {
        address w = actors[who % actors.length];
        uint256 s = vault.balanceOf(w);
        if (s == 0) return;
        vm.prank(thief);
        try vault.withdraw(s, 0, 0, thief, w) {
            revert("a thief withdrew someone's shares");
        } catch {}
        vm.prank(thief);
        try vault.withdrawOne(s, true, 0, thief, w) {
            revert("a thief withdrew someone's shares");
        } catch {}
        vm.prank(thief);
        try vault.transferFrom(w, thief, s) {
            revert("a thief moved someone's shares");
        } catch {}
    }

    function pause(bool on) external {
        vm.prank(guardian);
        vault.setDepositsPaused(on);
    }
}

contract VaultInvariantTest is V3Env {
    VaultHandler handler;
    RipaVaultV3 vault;

    function setUp() public {
        setUpV3();
        history(13);
        vault = RipaVaultV3(factory.createV3(address(pool), 1));
        handler = new VaultHandler(vault, pool, tA, tB, trader, guardian);
        tA.mint(address(trader), 1e30);
        tB.mint(address(trader), 1e30);
        // every actor starts with a position, so each run withdraws real money, not nothing
        for (uint256 i; i < handler.actorCount(); i++) handler.deposit(i, 1_000e18, 1_000e18);
        require(handler.deposits() == handler.actorCount(), "the starting deposits went in");
        targetContract(address(handler));
    }

    /// @notice Shares are only ever held by the people who deposited or were sent them.
    function invariant_sharesAddUp() public view {
        uint256 sum;
        for (uint256 i; i < handler.actorCount(); i++) sum += vault.balanceOf(handler.actors(i));
        assertEq(sum, vault.totalSupply());
        assertEq(vault.balanceOf(handler.thief()), 0);
    }

    /// @notice The thief only ever got tips, a share of fees, never anyone's deposit.
    function invariant_thiefGetsOnlyTips() public view {
        assertEq(tA.balanceOf(handler.thief()) - handler.thiefStart0(), handler.tips0());
        assertEq(tB.balanceOf(handler.thief()) - handler.thiefStart1(), handler.tips1());
        assertLe(handler.tips0(), (vault.totalFees0() * 200) / 10_000 + 1);
        assertLe(handler.tips1(), (vault.totalFees1() * 200) / 10_000 + 1);
    }

    /// @notice Every holder can always take everything out, paused or not, whatever the price.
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
