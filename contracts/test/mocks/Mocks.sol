// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {ERC20} from "solmate/src/tokens/ERC20.sol";

/// @notice A token with a fixed supply and a burn that lowers it.
contract MockFixedToken is ERC20 {
    constructor(address to, uint256 supply) ERC20("Fixed", "FIX", 18) {
        _mint(to, supply);
    }

    function burn(uint256 amount) external {
        _burn(msg.sender, amount);
    }
}

/// @notice A plain token anyone can mint, with chosen decimals.
contract MockToken is ERC20 {
    constructor(string memory s, uint8 d) ERC20(s, s, d) {}

    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }
}

/// @notice Wrapped ETH for tests.
contract MockWETH is ERC20 {
    constructor() ERC20("Wrapped Ether", "WETH", 18) {}

    function deposit() external payable {
        _mint(msg.sender, msg.value);
    }

    function withdraw(uint256 a) external {
        _burn(msg.sender, a);
        payable(msg.sender).transfer(a);
    }
}
