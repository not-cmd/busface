/**
 * Mapbox Directions API Service
 * Fetches real driving routes, polylines, and per-leg durations.
 */

interface Coordinates {
  lat: number;
  lng: number;
}

interface RouteStop extends Coordinates {
  id: string;
  name: string;
}

interface RouteLeg {
  duration: number; // seconds
  distance: number; // meters
}

export interface RouteResult {
  /** GeoJSON coordinates for the route polyline [[lng, lat], ...] */
  geometry: number[][];
  /** Per-leg durations/distances between consecutive waypoints */
  legs: RouteLeg[];
  /** Total duration in seconds */
  totalDuration: number;
  /** Total distance in meters */
  totalDistance: number;
  /** Per-stop cumulative ETA in minutes from start */
  stopETAs: number[];
}

// Simple in-memory cache to avoid excessive API calls
const routeCache = new Map<string, { result: RouteResult; timestamp: number }>();
const CACHE_TTL_MS = 30_000; // 30 seconds

function getCacheKey(waypoints: Coordinates[]): string {
  return waypoints.map(w => `${w.lat.toFixed(4)},${w.lng.toFixed(4)}`).join('|');
}

/**
 * Fetch a driving route from Mapbox Directions API
 * @param waypoints Array of coordinates in order
 * @returns RouteResult with geometry and per-leg data
 */
export async function getRoute(waypoints: Coordinates[]): Promise<RouteResult | null> {
  if (waypoints.length < 2) return null;

  const token = process.env.NEXT_PUBLIC_MAPBOX_ACCESS_TOKEN;
  if (!token) {
    console.warn('Mapbox token missing, falling back to straight lines');
    return buildStraightLineRoute(waypoints);
  }

  // Check cache
  const cacheKey = getCacheKey(waypoints);
  const cached = routeCache.get(cacheKey);
  if (cached && Date.now() - cached.timestamp < CACHE_TTL_MS) {
    return cached.result;
  }

  // Mapbox accepts max 25 waypoints per request
  const limitedWaypoints = waypoints.slice(0, 25);

  // Build coordinates string: "lng,lat;lng,lat;..."
  const coords = limitedWaypoints.map(w => `${w.lng},${w.lat}`).join(';');

  try {
    const response = await fetch(
      `https://api.mapbox.com/directions/v5/mapbox/driving/${coords}?` +
      `access_token=${token}&` +
      `geometries=geojson&` +
      `overview=full&` +
      `steps=false`
    );

    if (!response.ok) {
      console.error('Mapbox Directions API error:', response.status);
      return buildStraightLineRoute(waypoints);
    }

    const data = await response.json();

    if (!data.routes || data.routes.length === 0) {
      console.warn('No routes returned from Mapbox');
      return buildStraightLineRoute(waypoints);
    }

    const route = data.routes[0];
    const legs: RouteLeg[] = route.legs.map((leg: any) => ({
      duration: leg.duration,
      distance: leg.distance,
    }));

    // Calculate cumulative ETAs per stop (in minutes)
    const stopETAs: number[] = [0]; // First stop has ETA 0
    let cumulativeSeconds = 0;
    for (const leg of legs) {
      cumulativeSeconds += leg.duration;
      stopETAs.push(Math.round(cumulativeSeconds / 60));
    }

    const result: RouteResult = {
      geometry: route.geometry.coordinates, // [[lng, lat], ...]
      legs,
      totalDuration: route.duration,
      totalDistance: route.distance,
      stopETAs,
    };

    // Cache the result
    routeCache.set(cacheKey, { result, timestamp: Date.now() });

    return result;
  } catch (error) {
    console.error('Error fetching route from Mapbox:', error);
    return buildStraightLineRoute(waypoints);
  }
}

/**
 * Build a straight-line route (fallback when API is unavailable)
 */
function buildStraightLineRoute(waypoints: Coordinates[]): RouteResult {
  const geometry = waypoints.map(w => [w.lng, w.lat]);
  const legs: RouteLeg[] = [];
  const stopETAs: number[] = [0];
  let totalDuration = 0;
  let totalDistance = 0;

  for (let i = 0; i < waypoints.length - 1; i++) {
    const dist = haversineDistance(waypoints[i], waypoints[i + 1]);
    const distMeters = dist * 1000;
    // Estimate time at 25 km/h city speed
    const durationSeconds = (dist / 25) * 3600;

    legs.push({ duration: durationSeconds, distance: distMeters });
    totalDuration += durationSeconds;
    totalDistance += distMeters;
    stopETAs.push(Math.round(totalDuration / 60));
  }

  return { geometry, legs, totalDuration, totalDistance, stopETAs };
}

/**
 * Calculate distance between two coordinates using Haversine formula (km)
 */
function haversineDistance(a: Coordinates, b: Coordinates): number {
  const R = 6371;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const sinDLat = Math.sin(dLat / 2);
  const sinDLng = Math.sin(dLng / 2);
  const h = sinDLat * sinDLat +
    Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) *
    sinDLng * sinDLng;
  return R * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

function toRad(deg: number): number {
  return deg * (Math.PI / 180);
}

/**
 * Convenience: fetch route for a full bus trip
 * (bus current location → ordered student stops → school)
 */
export async function getRouteForStops(
  busLocation: Coordinates,
  orderedStops: RouteStop[],
  schoolLocation: Coordinates
): Promise<{ route: RouteResult | null; stops: RouteStop[] }> {
  const allWaypoints: Coordinates[] = [
    busLocation,
    ...orderedStops,
    schoolLocation,
  ];

  const route = await getRoute(allWaypoints);
  return { route, stops: orderedStops };
}

/**
 * Order stops using nearest-neighbor heuristic (fallback when no optimized route available)
 */
export function orderStopsByNearest(
  startLocation: Coordinates,
  stops: RouteStop[]
): RouteStop[] {
  const unvisited = [...stops];
  const ordered: RouteStop[] = [];
  let current = startLocation;

  while (unvisited.length > 0) {
    let nearestIdx = 0;
    let nearestDist = Infinity;

    for (let i = 0; i < unvisited.length; i++) {
      const dist = haversineDistance(current, unvisited[i]);
      if (dist < nearestDist) {
        nearestDist = dist;
        nearestIdx = i;
      }
    }

    const next = unvisited.splice(nearestIdx, 1)[0];
    ordered.push(next);
    current = next;
  }

  return ordered;
}
