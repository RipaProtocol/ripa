// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Script, console2} from "forge-std/Script.sol";
import {IPoolManager} from "v4-core/interfaces/IPoolManager.sol";
import {IUniswapV3Factory} from "../src/interfaces/IUniswapV3.sol";
import {ILaunchFactory} from "../src/token/ILaunch.sol";
import {RipaFactory} from "../src/vaults/RipaFactory.sol";
import {RipaV3Deployer, RipaV4Deployer} from "../src/vaults/RipaDeployers.sol";
import {RipaRouterFactory, IRipaFactoryForRouter} from "../src/fees/RipaFeeRouter.sol";

/// @notice Deploys the vault system: both deployers, the factory (its address predicted from the sender's nonce), and
///         the fee router factory. Addresses go to broadcast/<OUT>.env for the engine.
///         GUARDIAN: the address that may pause new deposits. LAUNCH_FACTORY: the launchpad tokens graduate from
///         (zero for none). OUT: the name of the address file.
contract Deploy is Script {
    address constant V3_FACTORY = 0x1f7d7550B1b028f7571E69A784071F0205FD2EfA;
    address constant POOL_MANAGER = 0x8366a39CC670B4001A1121B8F6A443A643e40951;
    address constant WETH = 0x0Bd7D308f8E1639FAb988df18A8011f41EAcAD73;

    function run() external {
        address guardian = vm.envAddress("GUARDIAN");
        address launch = vm.envOr("LAUNCH_FACTORY", address(0));
        string memory out = vm.envOr("OUT", string("local"));
        require(block.chainid == 4663, "Robinhood Chain only");
        vm.startBroadcast();
        address me = msg.sender;
        uint64 n = vm.getNonce(me);
        address predicted = vm.computeCreateAddress(me, n + 2);
        RipaV3Deployer d3 = new RipaV3Deployer(predicted);
        RipaV4Deployer d4 = new RipaV4Deployer(predicted);
        RipaFactory f = new RipaFactory(guardian, IUniswapV3Factory(V3_FACTORY), IPoolManager(POOL_MANAGER), d3, d4);
        require(address(f) == predicted, "factory address prediction");
        RipaRouterFactory rf = new RipaRouterFactory(IRipaFactoryForRouter(address(f)), ILaunchFactory(launch), WETH);
        vm.stopBroadcast();
        string memory env = string.concat(
            "RIPA_FACTORY=", vm.toString(address(f)), "\n",
            "RIPA_ROUTER_FACTORY=", vm.toString(address(rf)), "\n",
            "RIPA_START_BLOCK=", vm.toString(block.number), "\n"
        );
        vm.writeFile(string.concat("broadcast/", out, ".env"), env);
        console2.log("factory", address(f));
        console2.log("router factory", address(rf));
    }
}
