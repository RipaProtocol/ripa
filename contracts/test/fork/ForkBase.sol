// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Test} from "forge-std/Test.sol";
import {IPoolManager} from "v4-core/interfaces/IPoolManager.sol";
import {IUniswapV3Factory} from "../../src/interfaces/IUniswapV3.sol";
import {RipaFactory} from "../../src/vaults/RipaFactory.sol";
import {RipaV3Deployer, RipaV4Deployer} from "../../src/vaults/RipaDeployers.sol";

/// @notice Fork tests run on a copy of Robinhood Chain read through RPC_URL, meant to be the read-only proxy
///         (node scripts/readonly-proxy.mjs 8600, then RPC_URL=http://127.0.0.1:8600), which refuses anything but
///         reads. Without RPC_URL they skip.
abstract contract ForkBase is Test {
    address constant V3_FACTORY = 0x1f7d7550B1b028f7571E69A784071F0205FD2EfA;
    address constant POOL_MANAGER = 0x8366a39CC670B4001A1121B8F6A443A643e40951;
    address constant USDG = 0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168;
    address constant WETH = 0x0Bd7D308f8E1639FAb988df18A8011f41EAcAD73;
    address constant NVDA = 0xd0601CE157Db5bdC3162BbaC2a2C8aF5320D9EEC;
    address constant NVDA_USDG_500 = 0xd4EB21209C4D6093f80B5b84f5C45cc093EA14a3;
    address constant WETH_USDG_100 = 0x52e65B17fB6E5BA00Ed806f37Afcd2DaA50271Ca;

    function _fork() internal returns (bool) {
        string memory rpc = vm.envOr("RPC_URL", string(""));
        if (bytes(rpc).length == 0) {
            vm.skip(true);
            return false;
        }
        uint256 blk = vm.envOr("FORK_BLOCK", uint256(0));
        if (blk == 0) vm.createSelectFork(rpc);
        else vm.createSelectFork(rpc, blk);
        return true;
    }

    function _ripa(address guardian) internal returns (RipaFactory f) {
        uint64 n = vm.getNonce(address(this));
        address predicted = vm.computeCreateAddress(address(this), n + 2);
        RipaV3Deployer d3 = new RipaV3Deployer(predicted);
        RipaV4Deployer d4 = new RipaV4Deployer(predicted);
        f = new RipaFactory(guardian, IUniswapV3Factory(V3_FACTORY), IPoolManager(POOL_MANAGER), d3, d4);
    }
}
