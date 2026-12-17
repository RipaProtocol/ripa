// The Uniswap events Ripa reads, as ABI items and topics.
import { parseAbiItem, toEventSelector } from "viem";

export const V2_PAIR_CREATED = parseAbiItem("event PairCreated(address indexed token0, address indexed token1, address pair, uint256)");
export const V3_POOL_CREATED = parseAbiItem("event PoolCreated(address indexed token0, address indexed token1, uint24 indexed fee, int24 tickSpacing, address pool)");
export const V4_INITIALIZE = parseAbiItem("event Initialize(bytes32 indexed id, address indexed currency0, address indexed currency1, uint24 fee, int24 tickSpacing, address hooks, uint160 sqrtPriceX96, int24 tick)");
export const V3_SWAP = parseAbiItem("event Swap(address indexed sender, address indexed recipient, int256 amount0, int256 amount1, uint160 sqrtPriceX96, uint128 liquidity, int24 tick)");
export const V4_SWAP = parseAbiItem("event Swap(bytes32 indexed id, address indexed sender, int128 amount0, int128 amount1, uint160 sqrtPriceX96, uint128 liquidity, int24 tick, uint24 fee)");
export const V2_SWAP = parseAbiItem("event Swap(address indexed sender, uint256 amount0In, uint256 amount1In, uint256 amount0Out, uint256 amount1Out, address indexed to)");

export const TOPIC = {
  v2PairCreated: toEventSelector(V2_PAIR_CREATED),
  v3PoolCreated: toEventSelector(V3_POOL_CREATED),
  v4Initialize: toEventSelector(V4_INITIALIZE),
  v3Swap: toEventSelector(V3_SWAP),
  v4Swap: toEventSelector(V4_SWAP),
  v2Swap: toEventSelector(V2_SWAP),
} as const;
