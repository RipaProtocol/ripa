// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {IPoolManager} from "v4-core/interfaces/IPoolManager.sol";
import {PoolKey} from "v4-core/types/PoolKey.sol";
import {IUniswapV3Pool} from "../interfaces/IUniswapV3.sol";
import {RipaVaultV3} from "./RipaVaultV3.sol";
import {RipaVaultV4} from "./RipaVaultV4.sol";

/// @notice Holds the v3 vault's code so the factory stays under the contract size limit. Only the factory named at
///         deployment may use it.
contract RipaV3Deployer {
    address public immutable factory;

    error NotFactory();

    constructor(address factory_) {
        factory = factory_;
    }

    function deploy(IUniswapV3Pool pool, uint8 presetId, address depositor, string calldata name, string calldata symbol)
        external
        returns (address)
    {
        if (msg.sender != factory) revert NotFactory();
        return address(new RipaVaultV3(factory, pool, presetId, depositor, name, symbol));
    }
}

/// @notice Holds the v4 vault's code, as above.
contract RipaV4Deployer {
    address public immutable factory;

    error NotFactory();

    constructor(address factory_) {
        factory = factory_;
    }

    function deploy(IPoolManager manager, PoolKey calldata key, uint8 presetId, address depositor, string calldata name, string calldata symbol)
        external
        returns (address)
    {
        if (msg.sender != factory) revert NotFactory();
        return address(new RipaVaultV4(factory, manager, key, presetId, depositor, name, symbol));
    }
}
