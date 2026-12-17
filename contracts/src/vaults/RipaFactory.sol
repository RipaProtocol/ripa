// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {IPoolManager} from "v4-core/interfaces/IPoolManager.sol";
import {PoolKey} from "v4-core/types/PoolKey.sol";
import {PoolId, PoolIdLibrary} from "v4-core/types/PoolId.sol";
import {Currency} from "v4-core/types/Currency.sol";
import {StateLibrary} from "v4-core/libraries/StateLibrary.sol";
import {IUniswapV3Factory, IUniswapV3Pool} from "../interfaces/IUniswapV3.sol";
import {RipaRules} from "../libraries/RipaRules.sol";
import {RipaV3Deployer, RipaV4Deployer} from "./RipaDeployers.sol";

/// @title RipaFactory
/// @notice Anyone opens a vault for any real Uniswap pool with one of the fixed presets: one vault per pool and
///         preset. A pool is real when Uniswap's own v3 factory lists it, or the v4 pool manager has it initialized.
///         A v4 pool whose hook can act on adding or removing liquidity is refused, so no hook can ever stand between
///         a holder and a withdrawal.
///
///         Fee-funded vaults (preset 5) take deposits from one address only, the one that opened them (a fee router).
///
///         The guardian can pause new deposits into any vault, and hand its role to another address in two steps.
///         It cannot touch funds, change a vault's rules, or stop a withdrawal. The factory holds no funds.
contract RipaFactory {
    using PoolIdLibrary for PoolKey;
    using StateLibrary for IPoolManager;

    /// @notice Every v3 pool a vault opens on gets a price record at least this long (in observations).
    uint16 public constant MIN_CARDINALITY = 200;
    uint8 public constant FEE_FUNDED = 5;

    IUniswapV3Factory public immutable v3Factory;
    IPoolManager public immutable poolManager;
    RipaV3Deployer public immutable v3Deployer;
    RipaV4Deployer public immutable v4Deployer;

    address public guardian;
    address public pendingGuardian;

    /// @notice keccak256(pool or pool id, preset, depositor) => vault
    mapping(bytes32 => address) public vaultOf;
    mapping(address => bool) public isVault;
    address[] public allVaults;

    event VaultCreated(address indexed vault, bytes32 indexed pool, uint8 version, uint8 indexed preset, address depositor, address creator);
    event GuardianProposed(address indexed current, address indexed proposed);
    event GuardianChanged(address indexed previous, address indexed current);

    error NotAPool();
    error BadPreset();
    error Exists(address vault);
    error HookNotAllowed(address hooks);
    error NotGuardian();
    error NotProposed();
    error ZeroAddress();

    /// @dev The deployers are created with this factory's address (predicted from the deployer's nonce).
    constructor(address guardian_, IUniswapV3Factory v3Factory_, IPoolManager poolManager_, RipaV3Deployer v3Deployer_, RipaV4Deployer v4Deployer_) {
        if (guardian_ == address(0)) revert ZeroAddress();
        if (v3Deployer_.factory() != address(this) || v4Deployer_.factory() != address(this)) revert ZeroAddress();
        guardian = guardian_;
        v3Factory = v3Factory_;
        poolManager = poolManager_;
        v3Deployer = v3Deployer_;
        v4Deployer = v4Deployer_;
    }

    function vaultCount() external view returns (uint256) {
        return allVaults.length;
    }

    function keyOf(bytes32 pool, uint8 presetId, address depositor) public pure returns (bytes32) {
        return keccak256(abi.encode(pool, presetId, depositor));
    }

    // ------------------------------------------------------------------ open a vault

    function createV3(address pool, uint8 presetId) external returns (address) {
        if (presetId >= FEE_FUNDED) revert BadPreset();
        return _v3(pool, presetId, address(0));
    }

    function createV4(PoolKey calldata key, uint8 presetId) external returns (address) {
        if (presetId >= FEE_FUNDED) revert BadPreset();
        return _v4(key, presetId, address(0));
    }

    /// @notice A fee-funded vault that only the caller can deposit into.
    function createFeeVaultV3(address pool) external returns (address) {
        return _v3(pool, FEE_FUNDED, msg.sender);
    }

    function createFeeVaultV4(PoolKey calldata key) external returns (address) {
        return _v4(key, FEE_FUNDED, msg.sender);
    }

    function _v3(address pool, uint8 presetId, address depositor) internal returns (address vault) {
        if (pool.code.length == 0) revert NotAPool();
        IUniswapV3Pool p = IUniswapV3Pool(pool);
        (address t0, address t1, uint24 fee) = _poolTokens(p);
        if (v3Factory.getPool(t0, t1, fee) != pool) revert NotAPool();
        bytes32 k = keyOf(bytes32(uint256(uint160(pool))), presetId, depositor);
        if (vaultOf[k] != address(0)) revert Exists(vaultOf[k]);
        (,,, uint16 card, uint16 next,,) = p.slot0();
        if (card < MIN_CARDINALITY && next < MIN_CARDINALITY) p.increaseObservationCardinalityNext(MIN_CARDINALITY);
        (string memory name, string memory symbol) = _names(t0, t1, presetId);
        vault = v3Deployer.deploy(p, presetId, depositor, name, symbol);
        _register(k, vault, bytes32(uint256(uint160(pool))), 3, presetId, depositor);
    }

    /// @dev A contract that is not a pool answers none of these: refused as not a pool, not with a bare revert.
    function _poolTokens(IUniswapV3Pool p) internal view returns (address t0, address t1, uint24 fee) {
        try p.token0() returns (address a) {
            t0 = a;
        } catch {
            revert NotAPool();
        }
        try p.token1() returns (address b) {
            t1 = b;
        } catch {
            revert NotAPool();
        }
        try p.fee() returns (uint24 f) {
            fee = f;
        } catch {
            revert NotAPool();
        }
    }

    function _v4(PoolKey calldata key, uint8 presetId, address depositor) internal returns (address vault) {
        bytes32 id = PoolId.unwrap(key.toId());
        (uint160 sqrtP,,,) = poolManager.getSlot0(PoolId.wrap(id));
        if (sqrtP == 0) revert NotAPool();
        uint160 flags = uint160(address(key.hooks)) & 0x3fff;
        // before/after add and remove liquidity, and their return deltas
        if (flags & ((1 << 11) | (1 << 10) | (1 << 9) | (1 << 8) | (1 << 1) | (1 << 0)) != 0) revert HookNotAllowed(address(key.hooks));
        bytes32 k = keyOf(id, presetId, depositor);
        if (vaultOf[k] != address(0)) revert Exists(vaultOf[k]);
        (string memory name, string memory symbol) = _names(Currency.unwrap(key.currency0), Currency.unwrap(key.currency1), presetId);
        vault = v4Deployer.deploy(poolManager, key, presetId, depositor, name, symbol);
        _register(k, vault, id, 4, presetId, depositor);
    }

    function _register(bytes32 k, address vault, bytes32 pool, uint8 version, uint8 presetId, address depositor) internal {
        vaultOf[k] = vault;
        isVault[vault] = true;
        allVaults.push(vault);
        emit VaultCreated(vault, pool, version, presetId, depositor, msg.sender);
    }

    // ------------------------------------------------------------------ names

    function _symbol(address token) internal view returns (string memory) {
        if (token == address(0)) return "ETH";
        (bool ok, bytes memory r) = token.staticcall(abi.encodeWithSignature("symbol()"));
        if (!ok || r.length < 64) return "TOKEN";
        string memory s = abi.decode(r, (string));
        if (bytes(s).length == 0 || bytes(s).length > 16) return "TOKEN";
        return s;
    }

    function _names(address t0, address t1, uint8 presetId) internal view returns (string memory name, string memory symbol) {
        string[6] memory kinds = ["Wide", "Tight", "Follow", "One sided", "Stable", "Fee-funded"];
        string memory a = _symbol(t0);
        string memory b = _symbol(t1);
        name = string.concat("Ripa ", a, "/", b, " ", kinds[presetId]);
        symbol = string.concat("r", a, "-", b);
    }

    // ------------------------------------------------------------------ guardian

    function proposeGuardian(address next) external {
        if (msg.sender != guardian) revert NotGuardian();
        if (next == address(0)) revert ZeroAddress();
        pendingGuardian = next;
        emit GuardianProposed(guardian, next);
    }

    function acceptGuardian() external {
        if (msg.sender != pendingGuardian) revert NotProposed();
        emit GuardianChanged(guardian, msg.sender);
        guardian = msg.sender;
        pendingGuardian = address(0);
    }

    /// @notice Pause or resume new deposits into a set of vaults. Withdrawals are never affected.
    function setDepositsPaused(address[] calldata vaults, bool paused) external {
        if (msg.sender != guardian) revert NotGuardian();
        for (uint256 i; i < vaults.length; i++) {
            IPausable(vaults[i]).setDepositsPaused(paused);
        }
    }
}

interface IPausable {
    function setDepositsPaused(bool paused) external;
}
