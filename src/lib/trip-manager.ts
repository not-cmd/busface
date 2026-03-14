/**
 * Trip Manager Service
 * Handles trip lifecycle, real-time ETA calculation, delay detection,
 * and proximity-based parent notifications.
 */

import { db } from './firebase';
import { ref, set, get, remove, serverTimestamp, update } from 'firebase/database';
import { calculateDistance, calculateETA } from './route-utils';
import { notifyBusApproaching, notifyApproachingSchool, notifyBusDelay } from './notification-manager';
import { orderStopsByNearest } from './mapbox-directions';

// School location (Greenfield Public School, Mumbai)
const SCHOOL_LOCATION = { lat: 19.0176, lng: 72.8562 };
const ETA_UPDATE_COOLDOWN_MS = 15000; // 15 seconds between ETA updates
const PROXIMITY_THRESHOLD_MINUTES = 5; // Notify when ≤5 min away

interface TripStudent {
    studentId: string;
    name: string;
    parentId: string;
    latitude?: number;
    longitude?: number;
    pickupTime?: string;
    status: string;
    busId: string;
}

interface BusLocation {
    latitude: number;
    longitude: number;
    speed?: number;
}

// Track which notifications have been sent to avoid duplicates
const notifiedPickup = new Set<string>();
const notifiedSchool = new Set<string>();
let lastETAUpdate = 0;

/**
 * Start a trip for a bus
 */
export async function startTrip(
    busId: string,
    busName: string,
    driverName: string,
    students?: TripStudent[]
): Promise<boolean> {
    try {
        const tripRef = ref(db, `activeTrips/${busId}`);
        await set(tripRef, {
            status: 'in_progress',
            startTime: Date.now(),
            busName,
            driverName,
        });

        // Update bus status
        const busRef = ref(db, `buses/${busId}/status`);
        await set(busRef, 'On Route');

        // Clear any previous notifications tracking
        notifiedPickup.clear();
        notifiedSchool.clear();

        // Clear previous trip ETA and delay data
        await remove(ref(db, `tripETA/${busId}`));
        await remove(ref(db, `tripDelays/${busId}`));

        // Save optimized route order for map rendering
        if (students && students.length > 0) {
            const stopsWithCoords = students
                .filter(s => s.latitude && s.longitude)
                .map(s => ({
                    id: s.studentId,
                    name: s.name,
                    lat: s.latitude!,
                    lng: s.longitude!,
                }));

            // Get bus current location for ordering
            const busLocSnap = await get(ref(db, `busLocations/${busId}`));
            const busLoc = busLocSnap.val();
            const startLoc = busLoc
                ? { lat: busLoc.latitude, lng: busLoc.longitude }
                : SCHOOL_LOCATION;

            const ordered = orderStopsByNearest(startLoc, stopsWithCoords);

            const routeRef = ref(db, `tripRoute/${busId}`);
            await set(routeRef, {
                stops: ordered.map((s, i) => ({
                    id: s.id,
                    name: s.name,
                    lat: s.lat,
                    lng: s.lng,
                    sequence: i + 1,
                })),
                school: SCHOOL_LOCATION,
                updatedAt: Date.now(),
            });
        }

        console.log(`🚌 Trip started for ${busName} (${busId})`);
        return true;
    } catch (error) {
        console.error('Error starting trip:', error);
        return false;
    }
}

/**
 * End a trip for a bus
 */
export async function endTrip(busId: string): Promise<boolean> {
    try {
        const tripRef = ref(db, `activeTrips/${busId}`);
        await update(tripRef, {
            status: 'completed',
            endTime: Date.now(),
        });

        // Update bus status
        const busRef = ref(db, `buses/${busId}/status`);
        await set(busRef, 'Idle');

        // Clear ETA, delay, and route data
        await remove(ref(db, `tripETA/${busId}`));
        await remove(ref(db, `tripDelays/${busId}`));
        await remove(ref(db, `tripRoute/${busId}`));

        // Clear notification tracking
        notifiedPickup.clear();
        notifiedSchool.clear();

        console.log(`🏁 Trip ended for ${busId}`);
        return true;
    } catch (error) {
        console.error('Error ending trip:', error);
        return false;
    }
}

/**
 * Check if a trip is currently active
 */
export async function isTripActive(busId: string): Promise<boolean> {
    try {
        const tripRef = ref(db, `activeTrips/${busId}`);
        const snapshot = await get(tripRef);
        if (snapshot.exists()) {
            return snapshot.val().status === 'in_progress';
        }
        return false;
    } catch {
        return false;
    }
}

/**
 * Estimate ETA in minutes using distance and average speed
 */
function estimateETAMinutes(distanceKm: number, currentSpeedKmh?: number): number {
    // Use current speed if available and reasonable, otherwise default
    const speed = (currentSpeedKmh && currentSpeedKmh > 5) ? currentSpeedKmh : 25; // Default 25 km/h for city bus
    const timeHours = distanceKm / speed;
    return Math.max(1, Math.round(timeHours * 60));
}

/**
 * Update ETA for all students on a bus route (throttled to every 15s)
 */
export async function updateTripETA(
    busId: string,
    busLocation: BusLocation,
    students: TripStudent[]
): Promise<void> {
    const now = Date.now();
    if (now - lastETAUpdate < ETA_UPDATE_COOLDOWN_MS) return;
    lastETAUpdate = now;

    try {
        const updates: Record<string, any> = {};

        for (const student of students) {
            const studentLat = student.latitude;
            const studentLng = student.longitude;
            if (!studentLat || !studentLng) continue;

            // Distance from bus to student's pickup
            const distanceToPickup = calculateDistance(
                { lat: busLocation.latitude, lng: busLocation.longitude },
                { lat: studentLat, lng: studentLng }
            );

            // Distance from bus to school
            const distanceToSchool = calculateDistance(
                { lat: busLocation.latitude, lng: busLocation.longitude },
                SCHOOL_LOCATION
            );

            const etaToPickup = estimateETAMinutes(distanceToPickup, busLocation.speed);
            const etaToSchool = estimateETAMinutes(distanceToSchool, busLocation.speed);

            updates[`tripETA/${busId}/${student.studentId}`] = {
                distanceToPickupKm: Math.round(distanceToPickup * 100) / 100,
                etaToPickupMinutes: etaToPickup,
                distanceToSchoolKm: Math.round(distanceToSchool * 100) / 100,
                etaToSchoolMinutes: etaToSchool,
                scheduledPickup: student.pickupTime || '',
                studentName: student.name,
                lastUpdated: now,
            };
        }

        // Batch update all ETAs
        if (Object.keys(updates).length > 0) {
            const rootRef = ref(db);
            await update(rootRef, updates);
        }
    } catch (error) {
        console.error('Error updating trip ETA:', error);
    }
}

/**
 * Check for delays by comparing current ETA to scheduled pickup times
 */
export async function checkDelays(
    busId: string,
    busName: string,
    busLocation: BusLocation,
    students: TripStudent[]
): Promise<void> {
    try {
        const now = new Date();
        let maxDelayMinutes = 0;
        const affectedStudents: string[] = [];

        for (const student of students) {
            if (!student.pickupTime || !student.latitude || !student.longitude) continue;
            // Skip students already picked up
            if (student.status === 'On Board' || student.status === 'Present') continue;

            // Parse scheduled pickup time
            const [time, period] = student.pickupTime.split(' ');
            const [hours, minutes] = time.split(':').map(Number);
            let scheduledHour = hours;
            if (period === 'PM' && hours !== 12) scheduledHour += 12;
            if (period === 'AM' && hours === 12) scheduledHour = 0;

            const scheduledDate = new Date();
            scheduledDate.setHours(scheduledHour, minutes, 0, 0);

            // Calculate how far behind we are
            const distanceToStudent = calculateDistance(
                { lat: busLocation.latitude, lng: busLocation.longitude },
                { lat: student.latitude, lng: student.longitude }
            );
            const etaMinutes = estimateETAMinutes(distanceToStudent, busLocation.speed);
            const arrivalTime = new Date(now.getTime() + etaMinutes * 60000);

            // Delay = how many minutes after scheduled the bus will arrive
            const delayMs = arrivalTime.getTime() - scheduledDate.getTime();
            const delayMinutes = Math.round(delayMs / 60000);

            if (delayMinutes > 5) {
                if (delayMinutes > maxDelayMinutes) maxDelayMinutes = delayMinutes;
                affectedStudents.push(student.name);
            }
        }

        const delayRef = ref(db, `tripDelays/${busId}`);
        if (maxDelayMinutes > 5 && affectedStudents.length > 0) {
            await set(delayRef, {
                delayMinutes: maxDelayMinutes,
                reason: `Bus is running approximately ${maxDelayMinutes} minutes behind schedule`,
                affectedStudents,
                lastUpdated: Date.now(),
            });

            // Notify parents of affected students (collect parent IDs)
            const parentIds = students
                .filter(s => affectedStudents.includes(s.name))
                .map(s => s.parentId);

            if (parentIds.length > 0) {
                const uniqueParentIds = [...new Set(parentIds)];
                try {
                    await notifyBusDelay(uniqueParentIds, busName, busId, maxDelayMinutes);
                } catch (e) {
                    console.error('Error sending delay notifications:', e);
                }
            }
        } else {
            // No significant delay — clear any existing delay data
            await remove(delayRef);
        }
    } catch (error) {
        console.error('Error checking delays:', error);
    }
}

/**
 * Check if bus is ~5 minutes from any student's pickup or from school,
 * and send one-time notifications.
 */
export async function checkProximityNotifications(
    busId: string,
    busName: string,
    busLocation: BusLocation,
    students: TripStudent[]
): Promise<void> {
    try {
        for (const student of students) {
            if (!student.latitude || !student.longitude) continue;

            // --- Pickup proximity (only for students not yet on board) ---
            if (student.status !== 'On Board' && student.status !== 'Present') {
                const pickupKey = `pickup-${student.studentId}`;
                if (!notifiedPickup.has(pickupKey)) {
                    const distanceToPickup = calculateDistance(
                        { lat: busLocation.latitude, lng: busLocation.longitude },
                        { lat: student.latitude, lng: student.longitude }
                    );
                    const etaMinutes = estimateETAMinutes(distanceToPickup, busLocation.speed);

                    if (etaMinutes <= PROXIMITY_THRESHOLD_MINUTES) {
                        notifiedPickup.add(pickupKey);
                        try {
                            await notifyBusApproaching(
                                student.parentId,
                                student.name,
                                busName,
                                etaMinutes
                            );
                            console.log(`🔔 Pickup notification sent for ${student.name} (${etaMinutes} min away)`);
                        } catch (e) {
                            console.error(`Error sending pickup notification for ${student.name}:`, e);
                        }
                    }
                }
            }

            // --- School proximity (only for students on board) ---
            if (student.status === 'On Board') {
                const schoolKey = `school-${student.studentId}`;
                if (!notifiedSchool.has(schoolKey)) {
                    const distanceToSchool = calculateDistance(
                        { lat: busLocation.latitude, lng: busLocation.longitude },
                        SCHOOL_LOCATION
                    );
                    const etaMinutes = estimateETAMinutes(distanceToSchool, busLocation.speed);

                    if (etaMinutes <= PROXIMITY_THRESHOLD_MINUTES) {
                        notifiedSchool.add(schoolKey);
                        try {
                            await notifyApproachingSchool(
                                student.parentId,
                                student.name,
                                busName,
                                etaMinutes
                            );
                            console.log(`🏫 School notification sent for ${student.name} (${etaMinutes} min away)`);
                        } catch (e) {
                            console.error(`Error sending school notification for ${student.name}:`, e);
                        }
                    }
                }
            }
        }
    } catch (error) {
        console.error('Error checking proximity notifications:', error);
    }
}
