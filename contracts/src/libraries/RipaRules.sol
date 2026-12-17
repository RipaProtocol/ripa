// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {TickMath} from "v4-core/libraries/TickMath.sol";

/// @title RipaRules
/// @notice The strategy rules, fixed on chain. Every vault runs one preset, chosen when the vault is opened and never
///         changed. Nothing here is set by an owner or a keeper: the range a rebalance picks comes from the pool's own
///         price record (a 30 minute average) and how much that price has moved hour to hour, through the preset's
///         fixed numbers. The SDK has the same functions line for line (rules.ts), and a test checks they agree.
library RipaRules {
    enum Kind {
        Wide,
        Tight,
        Follow,
        OneSided,
        Stable,
        FeeFunded
    }

    /// @notice Where a vault's range sits against the price.
    uint8 internal constant AROUND = 0; // both tokens, the price inside
    uint8 internal constant ABOVE = 1; // token0 only, above the price: it is sold as the price rises into it
    uint8 internal constant BELOW = 2; // token1 only, below the price: it buys token0 as the price falls into it

    struct Preset {
        Kind kind;
        /// @dev half width = volatility (mean hourly move, in ticks) times volMul / 10, then held between the bounds
        uint16 volMul;
        int24 minHalf;
        int24 maxHalf;
        /// @dev false: the vault never swaps (fee-funded vaults, whose pools can charge a tax on every swap)
        bool swaps;
    }

    uint8 internal constant PRESETS = 6;
    /// @notice The price a deposit or rebalance is checked against: the pool's average over this window.
    uint32 internal constant TWAP_WINDOW = 30 minutes;
    /// @notice How far back volatility is read, in VOL_POINTS equal steps (shorter while the record is younger).
    uint32 internal constant VOL_WINDOW = 12 hours;
    uint32 internal constant VOL_MIN_WINDOW = 1 hours;
    uint32 internal constant VOL_POINTS = 12;
    /// @notice The price now may differ from the 30 minute average by at most this many ticks (about 1.5%) for a
    ///         deposit or rebalance to run. Withdrawals are never checked.
    int24 internal constant MAX_DEVIATION = 150;
    /// @notice At least this long between two rebalances of a vault.
    uint32 internal constant MIN_INTERVAL = 10 minutes;
    /// @notice The caller of a ready rebalance or a compound keeps this share of the fees it collects, in basis points.
    uint256 internal constant TIP_BPS = 200;

    function preset(uint8 id) internal pure returns (Preset memory p) {
        if (id == 0) return Preset(Kind.Wide, 120, 400, 6000, true);
        if (id == 1) return Preset(Kind.Tight, 40, 60, 2000, true);
        if (id == 2) return Preset(Kind.Follow, 70, 200, 4000, true);
        if (id == 3) return Preset(Kind.OneSided, 80, 200, 5000, true);
        if (id == 4) return Preset(Kind.Stable, 0, 10, 50, true);
        if (id == 5) return Preset(Kind.FeeFunded, 100, 400, 8000, false);
        revert("preset");
    }

    /// @notice Mean absolute change between consecutive hourly (or shorter) average ticks, from VOL_POINTS + 1
    ///         cumulative tick readings taken `step` seconds apart, oldest first.
    function volatility(int56[] memory cum, uint32 step) internal pure returns (uint256 vol) {
        uint256 n = cum.length;
        if (n < 3 || step == 0) return 0;
        int256 prev = (int256(cum[1]) - int256(cum[0])) / int256(uint256(step));
        uint256 sum;
        for (uint256 i = 2; i < n; i++) {
            int256 avg = (int256(cum[i]) - int256(cum[i - 1])) / int256(uint256(step));
            int256 d = avg - prev;
            sum += uint256(d < 0 ? -d : d);
            prev = avg;
        }
        vol = sum / (n - 2);
    }

    /// @notice The half width a preset uses at a volatility, a whole number of tick spacings, at least one.
    function halfWidth(Preset memory p, uint256 vol, int24 spacing) internal pure returns (int24 half) {
        uint256 raw = (vol * p.volMul) / 10;
        int256 h = raw > uint256(int256(p.maxHalf)) ? int256(p.maxHalf) : int256(raw);
        if (h < p.minHalf) h = p.minHalf;
        int256 s = spacing;
        h = ((h + s - 1) / s) * s;
        if (h < s) h = s;
        half = int24(h);
    }

    function floorTick(int24 t, int24 s) internal pure returns (int24) {
        int24 c = t / s;
        if (t < 0 && t % s != 0) c--;
        return c * s;
    }

    function _bounds(int24 s) private pure returns (int24 lo, int24 hi) {
        lo = -floorTick(-TickMath.MIN_TICK, s);
        if (lo < TickMath.MIN_TICK) lo += s;
        hi = floorTick(TickMath.MAX_TICK, s);
    }

    /// @notice The range a preset places: around the average price, or on one side of the price for a one-sided vault
    ///         (above when it holds more token0 by value, below otherwise). `center` is the 30 minute average tick
    ///         and `spot` the price now.
    function range(Preset memory p, int24 center, int24 spot, int24 spacing, int24 half, bool more0)
        internal
        pure
        returns (int24 lower, int24 upper, uint8 side)
    {
        (int24 lo, int24 hi) = _bounds(spacing);
        bool oneSided = p.kind == Kind.OneSided || (p.kind == Kind.FeeFunded && more0);
        if (!oneSided) {
            lower = floorTick(center - half, spacing);
            upper = floorTick(center + half, spacing);
            if (upper < center + half) upper += spacing;
            side = AROUND;
        } else if (more0) {
            int24 base = center > spot ? center : spot;
            lower = floorTick(base, spacing) + spacing;
            upper = lower + 2 * half;
            side = ABOVE;
        } else {
            int24 base = center < spot ? center : spot;
            upper = floorTick(base, spacing);
            lower = upper - 2 * half;
            side = BELOW;
        }
        if (lower < lo) lower = lo;
        if (upper > hi) upper = hi;
        if (upper <= lower) {
            // a range pressed against the end of the price scale: one spacing wide at that end
            if (lower + spacing <= hi) upper = lower + spacing;
            else lower = upper - spacing;
        }
    }

    /// @notice Whether the price has left the range in the way the preset reacts to.
    function outOfPlace(Preset memory p, int24 tick, int24 lower, int24 upper, uint8 side) internal pure returns (bool) {
        int24 width = upper - lower;
        if (side == ABOVE) return tick >= upper || tick < lower - width;
        if (side == BELOW) return tick < lower || tick >= upper + width;
        if (p.kind == Kind.Follow) {
            int24 mid = lower + width / 2;
            int24 d = tick > mid ? tick - mid : mid - tick;
            return d > width / 4;
        }
        return tick < lower || tick >= upper;
    }
}
