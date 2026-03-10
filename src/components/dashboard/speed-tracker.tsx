'use client';

import { useState, useEffect, useRef, useCallback } from 'react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Gauge } from 'lucide-react';
import { useToast } from '@/hooks/use-toast';
import { db } from '@/lib/firebase';
import { ref, set, serverTimestamp } from 'firebase/database';
import { updateTripETA, checkDelays, checkProximityNotifications } from '@/lib/trip-manager';
import type { StudentJson as StudentType } from '@/lib/data';

interface SpeedTrackerProps {
    busId: string;
    tripActive?: boolean;
    busName?: string;
    students?: StudentType[];
}

export function SpeedTracker({ busId, tripActive = false, busName = '', students = [] }: SpeedTrackerProps) {
    const [speed, setSpeed] = useState<number | null>(null);
    const { toast, dismiss } = useToast();
    const speedToastId = useRef<string | null>(null);
    const tripCheckCounter = useRef(0);

    useEffect(() => {
        let watchId: number;
        if (busId && navigator.geolocation) {
            watchId = navigator.geolocation.watchPosition(
                async (position) => {
                    const { latitude, longitude } = position.coords;
                    const currentSpeed = position.coords.speed ? position.coords.speed * 3.6 : 0; // m/s to km/h
                    setSpeed(currentSpeed);

                    if (currentSpeed > 55 && !speedToastId.current) {
                        const { id } = toast({
                            variant: "destructive",
                            title: "High Speed Warning",
                            description: "Please reduce your speed and drive safely.",
                            duration: Infinity, // Stays until dismissed
                        });
                        speedToastId.current = id;
                    } else if (currentSpeed <= 55 && speedToastId.current) {
                        dismiss(speedToastId.current);
                        speedToastId.current = null;
                    }

                    try {
                        const busLocationRef = ref(db, `busLocations/${busId}`);
                        await set(busLocationRef, {
                            latitude,
                            longitude,
                            speed: currentSpeed,
                            timestamp: serverTimestamp(),
                            liveCctvUrl: `https://placehold.co/600x400.png?text=Bus-${busId.split('_')[1]}-Live`
                        });
                    } catch (error) {
                        console.error("Error writing location to RTDB:", error);
                    }

                    // Trip-aware ETA updates (throttled internally by trip-manager)
                    if (tripActive && students.length > 0) {
                        tripCheckCounter.current++;
                        const busLocation = { latitude, longitude, speed: currentSpeed };

                        // Update ETA on every GPS tick (trip-manager handles throttling)
                        await updateTripETA(busId, busLocation, students);

                        // Check delays and proximity every 3rd GPS tick to reduce load
                        if (tripCheckCounter.current % 3 === 0) {
                            await checkDelays(busId, busName, busLocation, students);
                            await checkProximityNotifications(busId, busName, busLocation, students);
                        }
                    }
                },
                (error) => {
                    // Only log errors that aren't timeout related (silent fail for demo mode)
                    if (error.code !== 3) {
                        console.warn("Geolocation error:", error.message);
                    }
                    // Don't show toast for timeout errors in development
                },
                { enableHighAccuracy: true, timeout: 5000, maximumAge: 0 }
            );
        }

        return () => {
            if (watchId) {
                navigator.geolocation.clearWatch(watchId);
            }
            if (speedToastId.current) {
                dismiss(speedToastId.current);
            }
        };
    }, [busId, tripActive, students, busName, toast, dismiss]);

    return (
        <Card>
            <CardHeader>
                <div className="flex items-center gap-2">
                    <Gauge className="h-6 w-6 text-primary" />
                    <CardTitle>Speedometer</CardTitle>
                </div>
                <CardDescription>Real-time bus speed.</CardDescription>
            </CardHeader>
            <CardContent className="flex items-center justify-center h-32">
                {speed !== null ? (
                    <div className="text-center">
                        <span className="text-6xl font-bold">{speed.toFixed(0)}</span>
                        <span className="text-xl text-muted-foreground ml-2">km/h</span>
                    </div>
                ) : (
                    <p className="text-muted-foreground">Calculating speed...</p>
                )}
            </CardContent>
        </Card>
    );
}
