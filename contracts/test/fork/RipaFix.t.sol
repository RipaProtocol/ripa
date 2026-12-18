// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Test} from "forge-std/Test.sol";
import {RipaFedBurnPot} from "../../src/token/RipaFedBurnPot.sol";
import {RipaPayeeSplit, IRipaSplitterPayee} from "../../src/token/RipaPayeeSplit.sol";
import {RipaSplitter} from "../../src/token/RipaSplitter.sol";
import {ILaunchFactory, IBurnable} from "../../src/token/ILaunch.sol";

/// @notice The live RIPA setup on a copy of the chain: the fed pot takes the token, the payee split pays 70% of every
///         division to the owner and 10% to the fed pot, and the fed pot burns.
contract RipaFixFork is Test {
    address constant FACTORY = 0x7eD598BcEf8bd9Edd8C97A195C6d13f40801EC7e;
    address constant TOKEN = 0xa833Df99c2F098d5aa835503d34f15bFCde85685;
    address payable constant SPLITTER = payable(0x6a3203996b6E26430912892c53f63DBb5161936A);
    address constant OLD_POT = 0x0DE363ca0596a426FcC8d8126612BBfcfdb29FC6;
    address constant ROUTER = 0x208A93066Fe26a191eA2f331A01073d8A320FBf1;
    address payable constant OWNER = payable(0x9Eb98ccF09a233330E250ea470D82D3A3084F220);
    address constant GAS = 0xc79feA596D49DF887FFD3e6d3b6b348791B7DD1e;
    address constant LAUNCHER = 0xC561FA279880BE7B341cB0275e498B28B5a32CE5;

    function test_fix() public {
        string memory rpc = vm.envOr("RPC_URL", string(""));
        if (bytes(rpc).length == 0) { vm.skip(true); return; }
        vm.createSelectFork(rpc);
        vm.startPrank(GAS);
        RipaFedBurnPot pot = new RipaFedBurnPot(GAS, ILaunchFactory(FACTORY), SPLITTER, LAUNCHER);
        RipaPayeeSplit fwd = new RipaPayeeSplit(IRipaSplitterPayee(SPLITTER), OWNER, payable(address(pot)), 1250);
        pot.setToken(TOKEN);
        vm.stopPrank();
        assertEq(address(pot.token()), TOKEN);

        vm.prank(OWNER);
        RipaSplitter(SPLITTER).proposePayee(payable(address(fwd)));
        fwd.accept();
        assertEq(RipaSplitter(SPLITTER).payee(), address(fwd));

        uint256 o0 = OWNER.balance; uint256 p0 = address(pot).balance; uint256 r0 = ROUTER.balance; uint256 q0 = OLD_POT.balance;
        vm.deal(SPLITTER, SPLITTER.balance + 1 ether);
        uint256 amt = RipaSplitter(SPLITTER).undivided();
        RipaSplitter(SPLITTER).distribute();
        assertEq(RipaSplitter(SPLITTER).payeePending(), 0, "pushed, not pending");
        assertApproxEqAbs(OWNER.balance - o0, amt * 7000 / 10_000, 2, "owner 70%");
        assertApproxEqAbs(address(pot).balance - p0, amt * 1000 / 10_000, 2, "fed pot 10%");
        assertApproxEqAbs(ROUTER.balance - r0, amt * 1000 / 10_000, 2, "router 10%");
        assertApproxEqAbs(OLD_POT.balance - q0, amt * 1000 / 10_000, 2, "old pot 10%");

        uint256 s0 = IBurnable(TOKEN).totalSupply();
        vm.warp(block.timestamp + 2 days);
        pot.burn(0);
        assertLt(IBurnable(TOKEN).totalSupply(), s0, "supply fell");

        // the owner can take the payee role back
        vm.prank(OWNER);
        fwd.handBack(OWNER);
        vm.prank(OWNER);
        RipaSplitter(SPLITTER).acceptPayee();
        assertEq(RipaSplitter(SPLITTER).payee(), OWNER);
    }
}
