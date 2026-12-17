// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Test} from "forge-std/Test.sol";
import {PoolManager} from "v4-core/PoolManager.sol";
import {IPoolManager} from "v4-core/interfaces/IPoolManager.sol";
import {IHooks} from "v4-core/interfaces/IHooks.sol";
import {PoolKey} from "v4-core/types/PoolKey.sol";
import {Currency, CurrencyLibrary} from "v4-core/types/Currency.sol";
import {TickMath} from "v4-core/libraries/TickMath.sol";
import {ModifyLiquidityParams, SwapParams} from "v4-core/types/PoolOperation.sol";
import {PoolModifyLiquidityTest} from "v4-core/test/PoolModifyLiquidityTest.sol";
import {PoolSwapTest} from "v4-core/test/PoolSwapTest.sol";
import {RipaBurnPot} from "../src/token/RipaBurnPot.sol";
import {RipaSplitter} from "../src/token/RipaSplitter.sol";
import {ILaunchFactory, ILaunchFeeEscrow} from "../src/token/ILaunch.sol";
import {RipaFeeRouter, RipaRouterFactory, IRipaFactoryForRouter} from "../src/fees/RipaFeeRouter.sol";
import {RipaFactory} from "../src/vaults/RipaFactory.sol";
import {RipaV3Deployer, RipaV4Deployer} from "../src/vaults/RipaDeployers.sol";
import {RipaVaultV4} from "../src/vaults/RipaVaultV4.sol";
import {IUniswapV3Factory} from "../src/interfaces/IUniswapV3.sol";
import {MockEscrow, MockCurve, MockFactory} from "./mocks/LaunchMocks.sol";
import {MockFixedToken, MockWETH} from "./mocks/Mocks.sol";

/// @notice The token's setup against a stand-in launch factory and a local v4 pool manager: the three-way splitter,
///         the burn pot (a burn lowers the total supply), and the token's own fee router (saves on the curve, builds
///         liquidity in the pool after graduation, never gives it back). The shares here are test numbers.
contract TokenTest is Test {
    PoolManager manager;
    MockEscrow escrow;
    MockFactory launch;
    RipaBurnPot pot;
    RipaSplitter splitter;
    RipaFeeRouter router;
    RipaFactory ripa;
    RipaRouterFactory routers;
    MockFixedToken token;
    MockCurve curve;
    address bot = makeAddr("bot");
    address dev = makeAddr("dev");
    address payable owner = payable(makeAddr("owner"));
    uint16 constant P = 6000;
    uint16 constant R = 2500;
    uint16 constant B = 1500;

    function setUp() public {
        vm.warp(1_800_000_000);
        manager = new PoolManager(address(this));
        escrow = new MockEscrow();
        launch = new MockFactory(escrow, address(manager), address(0));
        uint64 n = vm.getNonce(address(this));
        address predicted = vm.computeCreateAddress(address(this), n + 2);
        ripa = new RipaFactory(makeAddr("guardian"), IUniswapV3Factory(address(0xdead)), manager, new RipaV3Deployer(predicted), new RipaV4Deployer(predicted));
        routers = new RipaRouterFactory(IRipaFactoryForRouter(address(ripa)), ILaunchFactory(address(launch)), address(new MockWETH()));
        router = RipaFeeRouter(payable(routers.create(dev)));
        n = vm.getNonce(address(this));
        pot = new RipaBurnPot(bot, ILaunchFactory(address(launch)), vm.computeCreateAddress(address(this), n + 1), dev);
        splitter = new RipaSplitter(owner, payable(address(router)), payable(address(pot)), ILaunchFeeEscrow(address(escrow)), P, R, B);
        token = new MockFixedToken(address(this), 1_000_000_000e18);
        curve = new MockCurve(token, escrow, address(splitter));
        token.transfer(address(curve), 500_000_000e18);
        ILaunchFactory.Launch memory l;
        l.exists = true;
        l.token = address(token);
        l.curve = address(curve);
        l.deployer = dev;
        l.creatorFeeRecipient = address(splitter);
        l.creatorTaxBps = 300;
        l.phase = ILaunchFactory.Phase.Curve;
        launch.set(address(token), l);
        vm.prank(bot);
        pot.setToken(address(token));
        vm.prank(dev);
        router.bindLaunch(address(token));
    }

    function _trade(uint256 eth) internal {
        vm.deal(address(this), eth);
        curve.buy{value: eth}(eth, 0, address(this));
    }

    function test_splitterDividesThreeWaysAndAddsUp() public {
        _trade(10 ether);
        uint256 tax = (10 ether * 300) / 10_000;
        splitter.sweep();
        uint256 toOwner = (tax * P) / 10_000;
        uint256 toRouter = (tax * R) / 10_000;
        assertEq(owner.balance, toOwner);
        assertEq(address(router).balance, toRouter);
        assertEq(address(pot).balance, tax - toOwner - toRouter);
        assertEq(splitter.totalDivided(), tax);
        assertEq(splitter.totalToPayee() + splitter.totalToRouter() + splitter.totalToPot(), tax);
    }

    function testFuzz_partsAlwaysAddUp(uint96 amount) public {
        uint256 a = bound(uint256(amount), 1, 1e27);
        vm.deal(address(splitter), a);
        splitter.distribute();
        assertEq(splitter.totalToPayee() + splitter.totalToRouter() + splitter.totalToPot(), a);
        assertEq(address(splitter).balance, 0);
    }

    function test_sharesAreCheckedAtDeployment() public {
        vm.expectRevert(RipaSplitter.BadShares.selector);
        new RipaSplitter(owner, payable(address(router)), payable(address(pot)), ILaunchFeeEscrow(address(escrow)), 5000, 2000, 2000);
        vm.expectRevert(RipaSplitter.PotNotWired.selector);
        new RipaSplitter(owner, payable(address(router)), payable(address(pot)), ILaunchFeeEscrow(address(escrow)), P, R, B);
    }

    function test_payeeHandsOverInTwoStepsAndNobodyElseCan() public {
        address payable next = payable(makeAddr("next"));
        vm.prank(dev);
        vm.expectRevert(RipaSplitter.NotPayee.selector);
        splitter.proposePayee(next);
        vm.prank(owner);
        splitter.proposePayee(next);
        vm.prank(next);
        splitter.acceptPayee();
        assertEq(splitter.payee(), next);
        vm.deal(address(splitter), 1 ether);
        splitter.distribute();
        assertEq(next.balance, (1 ether * uint256(P)) / 10_000);
    }

    function test_aRefusingPayeeDoesNotHoldUpTheOthers() public {
        Refuser r = new Refuser();
        vm.prank(owner);
        splitter.proposePayee(payable(address(r)));
        vm.prank(address(r));
        splitter.acceptPayee();
        vm.deal(address(splitter), 1 ether);
        splitter.distribute();
        assertEq(address(router).balance, (1 ether * uint256(R)) / 10_000);
        assertEq(splitter.payeePending(), (1 ether * uint256(P)) / 10_000);
        vm.prank(address(r));
        splitter.withdrawPending(payable(makeAddr("elsewhere")));
        assertEq(makeAddr("elsewhere").balance, (1 ether * uint256(P)) / 10_000);
    }

    function test_burnLowersTheTotalSupply() public {
        _trade(10 ether);
        splitter.sweep();
        vm.warp(vm.getBlockTimestamp() + 31 minutes);
        uint256 supply = token.totalSupply();
        (uint256 spent, uint256 burned) = pot.burn(0);
        assertGt(spent, 0);
        assertGt(burned, 0);
        assertEq(supply - token.totalSupply(), burned);
    }

    function test_routerSavesOnTheCurveThenBuildsLiquidityInThePool() public {
        _trade(20 ether);
        splitter.sweep();
        uint256 saved = address(router).balance;
        assertGt(saved, 0);
        assertEq(router.stage(), 1);
        router.sweep();
        assertEq(router.vault(), address(0), "no pool yet: it saves");
        assertEq(address(router).balance, saved);

        // graduation: the token moves to its v4 pool (ETH and the token, no hook in this local copy)
        PoolKey memory key = PoolKey(CurrencyLibrary.ADDRESS_ZERO, Currency.wrap(address(token)), 10_000, 200, IHooks(address(0)));
        manager.initialize(key, TickMath.getSqrtPriceAtTick(138_000));
        PoolModifyLiquidityTest lp = new PoolModifyLiquidityTest(manager);
        token.approve(address(lp), type(uint256).max);
        vm.deal(address(this), 100 ether);
        lp.modifyLiquidity{value: 100 ether}(key, ModifyLiquidityParams(120_000, 160_000, 1e21, 0), "");
        ILaunchFactory.Launch memory l = launch.getLaunchedToken(address(token));
        l.phase = ILaunchFactory.Phase.PoolCreated;
        l.poolFee = 10_000;
        l.tickSpacing = 200;
        launch.set(address(token), l);
        assertEq(router.stage(), 2);

        // the first sweep opens the vault; its record needs half an hour before the first deposit
        router.sweep();
        RipaVaultV4 v = RipaVaultV4(payable(router.vault()));
        assertTrue(address(v) != address(0));
        assertEq(v.depositor(), address(router));
        assertEq(router.deposits(), 0);
        for (uint256 i; i < 8; i++) {
            vm.warp(vm.getBlockTimestamp() + 300);
            v.record();
        }
        router.sweep();
        assertEq(router.deposits(), 1);
        assertGt(v.balanceOf(address(router)), 0);
        assertGt(v.liquidity(), 0);
        // ETH only: it sits on one side as bids under the token's price
        assertEq(v.side(), 1);
        // nobody, the creator included, can take it out
        vm.prank(dev);
        vm.expectRevert();
        v.withdraw(1, 0, 0, dev, address(router));
        (bool ok,) = address(router).call(abi.encodeWithSignature("withdraw(uint256)", 1));
        assertFalse(ok);
    }

    function test_routerBindsOnceAndOnlyByItsCreator() public {
        RipaFeeRouter r2 = RipaFeeRouter(payable(routers.create(dev)));
        vm.expectRevert(RipaFeeRouter.NotCreator.selector);
        r2.bindLaunch(address(token));
        vm.prank(dev);
        r2.bindLaunch(address(token));
        vm.prank(dev);
        vm.expectRevert(RipaFeeRouter.AlreadyBound.selector);
        r2.bindLaunch(address(token));
        RipaFeeRouter r3 = RipaFeeRouter(payable(routers.create(dev)));
        vm.prank(dev);
        vm.expectRevert(RipaFeeRouter.NotALaunch.selector);
        r3.bindLaunch(makeAddr("not a launch"));
    }

    receive() external payable {}
}

contract Refuser {
    receive() external payable {
        revert("no");
    }
}
