// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Script, console2} from "forge-std/Script.sol";
import {ILaunchFactory, ILaunchFeeEscrow} from "../src/token/ILaunch.sol";
import {RipaBurnPot} from "../src/token/RipaBurnPot.sol";
import {RipaSplitter} from "../src/token/RipaSplitter.sol";
import {RipaRouterFactory, RipaFeeRouter} from "../src/fees/RipaFeeRouter.sol";

/// @notice The token's setup, in the order the launch runbook sets: the token's own fee router, the burn pot (pointing
///         at the splitter's predicted address), and the splitter, all before the launch; then the launch, and the
///         pot and the router bound to the token.
///         The launch factory and the division of the tax come from config/local.json, which only the owner's
///         machine has. Run `deploy` then `launch`, both from the dev wallet (it deploys, receives its share, and
///         launches).
contract Token is Script {
    struct Local {
        address launchFactory;
        uint16 owner;
        uint16 liquidity;
        uint16 burn;
    }

    function _local() internal view returns (Local memory l) {
        string memory j = vm.readFile("../config/local.json");
        l.launchFactory = vm.parseJsonAddress(j, ".launchFactory");
        l.owner = uint16(vm.parseJsonUint(j, ".shares.owner"));
        l.liquidity = uint16(vm.parseJsonUint(j, ".shares.liquidity"));
        l.burn = uint16(vm.parseJsonUint(j, ".shares.burn"));
        require(uint256(l.owner) + l.liquidity + l.burn == 10_000, "shares must add up to 10,000");
    }

    /// @notice ROUTER_FACTORY: from the vault system's deploy. LAUNCHER: the wallet that will create the token on the
    ///         launchpad (the burn pot accepts only its token; the dev wallet by default). PAYEE: where the owner's part goes (the dev wallet by
    ///         default). OUT: the address file to add to.
    function deploy() external {
        Local memory c = _local();
        RipaRouterFactory rf = RipaRouterFactory(vm.envAddress("ROUTER_FACTORY"));
        string memory out = vm.envOr("OUT", string("local"));
        require(block.chainid == 4663, "Robinhood Chain only");
        vm.startBroadcast();
        address dev = msg.sender;
        address payable payee = payable(vm.envOr("PAYEE", dev));
        ILaunchFactory f = ILaunchFactory(c.launchFactory);
        address router = rf.create(dev);
        uint64 n = vm.getNonce(dev);
        address launcher = vm.envOr("LAUNCHER", dev);
        RipaBurnPot pot = new RipaBurnPot(dev, f, vm.computeCreateAddress(dev, n + 1), launcher);
        RipaSplitter splitter = new RipaSplitter(payee, payable(router), payable(address(pot)), ILaunchFeeEscrow(f.feeEscrow()), c.owner, c.liquidity, c.burn);
        vm.stopBroadcast();
        require(pot.splitter() == address(splitter), "the pot points at the splitter");
        require(pot.expectedDeployer() == launcher && pot.setter() == dev && splitter.payee() == payee, "wallets");
        string memory path = string.concat("broadcast/", out, ".env");
        string memory prev = vm.exists(path) ? vm.readFile(path) : "";
        vm.writeFile(path, string.concat(prev, "RIPA_TOKEN_ROUTER=", vm.toString(router), "\nRIPA_BURN_POT=", vm.toString(address(pot)), "\nRIPA_SPLITTER=", vm.toString(address(splitter)), "\n"));
        console2.log("router", router);
        console2.log("burn pot", address(pot));
        console2.log("splitter", address(splitter));
    }

    /// @notice Launches the token from the dev wallet with the tax paid to the splitter, then binds the pot and the
    ///         router to it. SPLITTER, BURN_POT, TOKEN_ROUTER from deploy; NAME, SYMBOL, LOGO, DESCRIPTION, WEBSITE,
    ///         TWITTER for the launch; BUY_WEI an opening buy inside the launch (0 for none).
    function launch() external {
        Local memory c = _local();
        ILaunchFactory f = ILaunchFactory(c.launchFactory);
        RipaSplitter splitter = RipaSplitter(payable(vm.envAddress("SPLITTER")));
        RipaBurnPot pot = RipaBurnPot(payable(vm.envAddress("BURN_POT")));
        RipaFeeRouter router = RipaFeeRouter(payable(vm.envAddress("TOKEN_ROUTER")));
        string memory out = vm.envOr("OUT", string("local"));
        ILaunchFactory.TokenParams memory p;
        p.name = vm.envOr("NAME", string("Ripa"));
        p.symbol = vm.envOr("SYMBOL", string("RIPA"));
        p.logo = vm.envOr("LOGO", string(""));
        p.description = vm.envOr("DESCRIPTION", string("Liquidity strategies on Robinhood Chain."));
        p.socials.website = vm.envOr("WEBSITE", string(""));
        p.socials.twitter = vm.envOr("TWITTER", string(""));
        p.creatorFeeRecipient = address(splitter);
        p.creatorTaxBps = 300;
        p.buybackEnabled = false;
        p.salt = keccak256(abi.encode(msg.sender, block.timestamp, p.symbol));
        uint256 buy = vm.envOr("BUY_WEI", uint256(0));
        vm.startBroadcast();
        (address token,) = f.launchToken{value: f.launchFee() + buy}(p, 0, address(0), new address[](0));
        pot.setToken(token);
        router.bindLaunch(token);
        vm.stopBroadcast();
        string memory path = string.concat("broadcast/", out, ".env");
        vm.writeFile(path, string.concat(vm.readFile(path), "RIPA_TOKEN=", vm.toString(token), "\n"));
        console2.log("token", token);
    }
}
