/**
 * Address Utilities
 * Serviceability check: validates if a location falls within a bus's service area
 */

import studentsData from '@/lib/students.json';

interface Coordinates {
  lat: number;
  lng: number;
}

const MAX_SERVICE_RADIUS_KM = 5; // Maximum distance from bus route center

/**
 * Calculate Haversine distance between two coordinates (km)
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
 * Get the service area center and radius for a bus route
 * Computed from existing student locations on that bus
 */
export function getBusServiceArea(busId: string): { center: Coordinates; radiusKm: number } | null {
  const students = Object.values(studentsData as Record<string, any>);
  const busStudents = students.filter(
    (s) => s.busId === busId && s.latitude && s.longitude
  );

  if (busStudents.length === 0) return null;

  // Compute centroid
  const sumLat = busStudents.reduce((sum, s) => sum + s.latitude, 0);
  const sumLng = busStudents.reduce((sum, s) => sum + s.longitude, 0);
  const center: Coordinates = {
    lat: sumLat / busStudents.length,
    lng: sumLng / busStudents.length,
  };

  // Compute max distance from centroid to any student
  let maxDist = 0;
  for (const s of busStudents) {
    const d = haversineDistance(center, { lat: s.latitude, lng: s.longitude });
    if (d > maxDist) maxDist = d;
  }

  // Add buffer (1.5km) to allow some flexibility
  const radiusKm = Math.max(maxDist + 1.5, 2);

  return { center, radiusKm };
}

/**
 * Check if a location is serviceable by a given bus
 * Returns { serviceable, distance, maxRadius }
 */
export function isLocationServiceable(
  busId: string,
  lat: number,
  lng: number
): { serviceable: boolean; distanceKm: number; maxRadiusKm: number; busName?: string } {
  const area = getBusServiceArea(busId);

  if (!area) {
    // No existing students on this bus — allow any location
    return { serviceable: true, distanceKm: 0, maxRadiusKm: MAX_SERVICE_RADIUS_KM };
  }

  const distance = haversineDistance(area.center, { lat, lng });
  const maxRadius = Math.min(area.radiusKm, MAX_SERVICE_RADIUS_KM);

  return {
    serviceable: distance <= maxRadius,
    distanceKm: Math.round(distance * 10) / 10,
    maxRadiusKm: Math.round(maxRadius * 10) / 10,
  };
}

/**
 * Validate Indian pincode (6 digits)
 */
export function isValidIndianPincode(pincode: string): boolean {
  return /^[1-9][0-9]{5}$/.test(pincode.trim());
}
