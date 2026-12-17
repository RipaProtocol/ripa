// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

interface IPoolV3 {
    function token0() external view returns (address);
    function token1() external view returns (address);
    function swap(address recipient, bool zeroForOne, int256 amountSpecified, uint160 sqrtPriceLimitX96, bytes calldata data)
        external
        returns (int256, int256);
}

interface IERC20s {
    function transferFrom(address, address, uint256) external returns (bool);
}

/// @notice For the fork rehearsal only: an exact-input swap through a Uniswap v3 pool, paid from the caller's approved
///         balance, the way any router does it. Deployed on a local fork, never on the real chain.
contract SwapHelper {
    address private _payer;
    address private _pool;

    function swap(address pool, bool zeroForOne, uint256 amountIn, uint160 limit) external returns (int256 a0, int256 a1) {
        _payer = msg.sender;
        _pool = pool;
        if (limit == 0) limit = zeroForOne ? 4295128740 : 1461446703485210103287273052203988822378723970341;
        (a0, a1) = IPoolV3(pool).swap(msg.sender, zeroForOne, int256(amountIn), limit, "");
        _payer = address(0);
        _pool = address(0);
    }

    function uniswapV3SwapCallback(int256 a0, int256 a1, bytes calldata) external {
        require(msg.sender == _pool, "pool");
        if (a0 > 0) IERC20s(IPoolV3(msg.sender).token0()).transferFrom(_payer, msg.sender, uint256(a0));
        if (a1 > 0) IERC20s(IPoolV3(msg.sender).token1()).transferFrom(_payer, msg.sender, uint256(a1));
    }
}
