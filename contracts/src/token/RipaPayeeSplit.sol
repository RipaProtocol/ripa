// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

interface IRipaSplitterPayee {
    function acceptPayee() external;
    function proposePayee(address payable next) external;
    function withdrawPending(address payable to) external;
    function payeePendingOf(address who) external view returns (uint256);
}

/// @title RipaPayeeSplit
/// @notice Stands as the splitter's payee and divides what it receives between the owner's wallet and a burn pot, at
///         a share fixed at deployment. Nothing else can happen to its ETH. The owner can hand the payee role on to
///         another wallet at any time (the splitter's own two-step change), which ends this split.
contract RipaPayeeSplit {
    uint256 internal constant BPS = 10_000;

    IRipaSplitterPayee public immutable splitter;
    address payable public immutable owner;
    address payable public immutable pot;
    uint256 public immutable potBps;

    error NotOwner();
    error PayFailed();
    error BadShare();

    event Forwarded(uint256 toOwner, uint256 toPot);

    constructor(IRipaSplitterPayee splitter_, address payable owner_, address payable pot_, uint256 potBps_) {
        if (potBps_ == 0 || potBps_ >= BPS || owner_ == address(0) || pot_ == address(0) || address(splitter_) == address(0)) revert BadShare();
        splitter = splitter_;
        owner = owner_;
        pot = pot_;
        potBps = potBps_;
    }

    receive() external payable {
        _forward();
    }

    /// @notice Takes the payee role once the owner has proposed this contract. Anyone may call it.
    function accept() external {
        splitter.acceptPayee();
    }

    /// @notice Collects any part the splitter could not push here, and passes on whatever is held. Anyone may call it.
    function flush() external {
        if (splitter.payeePendingOf(address(this)) > 0) splitter.withdrawPending(payable(address(this)));
        _forward();
    }

    /// @notice The owner proposes the next payee (for example its own wallet again); that wallet then accepts.
    function handBack(address payable next) external {
        if (msg.sender != owner) revert NotOwner();
        splitter.proposePayee(next);
    }

    function _forward() internal {
        uint256 b = address(this).balance;
        if (b == 0) return;
        uint256 toPot = (b * potBps) / BPS;
        uint256 toOwner = b - toPot;
        (bool ok,) = pot.call{value: toPot}("");
        if (!ok) revert PayFailed();
        (ok,) = owner.call{value: toOwner}("");
        if (!ok) revert PayFailed();
        emit Forwarded(toOwner, toPot);
    }
}
