
'use client';

import React, { useState, useEffect, useMemo, useCallback } from 'react';
import dynamic from 'next/dynamic';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Map as MapIcon, Home, Loader, AlertTriangle, Bus, CheckCircle, Clock, Navigation } from 'lucide-react';
import { db } from '@/lib/firebase';
import { ref, onValue } from 'firebase/database';
import type { StudentJson as StudentType } from '@/lib/data';
import { ScrollArea } from '../ui/scroll-area';
import { Badge } from '../ui/badge';
import { getRoute, orderStopsByNearest, type RouteResult } from '@/lib/mapbox-directions';

// Dynamically import the Map components with no SSR
const MapComponent = dynamic(() => import('react-map-gl').then(mod => mod.Map || mod.default), { 
  ssr: false,
  loading: () => <div className="flex items-center justify-center h-full"><Loader className="h-8 w-8 animate-spin" /></div>
});

const MarkerComponent = dynamic(() => import('react-map-gl').then(mod => mod.Marker), { 
  ssr: false 
});

const NavigationControlComponent = dynamic(() => import('react-map-gl').then(mod => mod.NavigationControl), { 
  ssr: false 
});

const SourceComponent = dynamic(() => import('react-map-gl').then(mod => mod.Source), {
  ssr: false
});

const LayerComponent = dynamic(() => import('react-map-gl').then(mod => mod.Layer), {
  ssr: false
});

// School location
const SCHOOL_LOCATION = { lat: 19.0176, lng: 72.8562 };

interface RouteMapCardProps {
  busId: string;
  students: StudentType[];
}

interface BusLocation {
  latitude: number;
  longitude: number;
  speed?: number;
}

interface RouteStopData {
  id: string;
  name: string;
  lat: number;
  lng: number;
  sequence: number;
}

interface TripRouteData {
  stops: RouteStopData[];
  school: { lat: number; lng: number };
  updatedAt: number;
}

// Browser compatibility check
const isBrowserSupported = () => {
  if (typeof window === 'undefined') return false;
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl') || canvas.getContext('experimental-webgl');
    return !!gl && typeof Worker !== 'undefined' && typeof ArrayBuffer !== 'undefined';
  } catch (e) {
    return false;
  }
};

function RouteMapCardComponent({ busId, students }: RouteMapCardProps) {
  const [location, setLocation] = useState<BusLocation | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [browserSupported, setBrowserSupported] = useState(true);
  const [viewState, setViewState] = useState({
    latitude: 19.0760,
    longitude: 72.8777,
    zoom: 10
  });

  // Route data
  const [routeResult, setRouteResult] = useState<RouteResult | null>(null);
  const [tripRoute, setTripRoute] = useState<TripRouteData | null>(null);
  const [routeLoading, setRouteLoading] = useState(false);
  const [attendanceData, setAttendanceData] = useState<Record<string, { status: string }>>({});

  const mapboxToken = process.env.NEXT_PUBLIC_MAPBOX_ACCESS_TOKEN;

  useEffect(() => {
    setBrowserSupported(isBrowserSupported());
  }, []);

  // Listen for bus location
  useEffect(() => {
    if (!busId) return;
    setIsLoading(true);
    const busLocationRef = ref(db, `busLocations/${busId}`);

    const unsubscribe = onValue(busLocationRef, (snapshot) => {
      setIsLoading(false);
      const data = snapshot.val();
      if (data) {
        setLocation({
          latitude: data.latitude,
          longitude: data.longitude,
          speed: data.speed,
        });
        setViewState(prev => ({...prev, latitude: data.latitude, longitude: data.longitude, zoom: 13}));
        setError(null);
      } else {
        setError('Bus is currently offline. No location data available.');
        setLocation(null);
      }
    }, (err) => {
      console.error('RTDB snapshot error:', err);
      setError('Could not connect to live tracking service.');
      setIsLoading(false);
    });

    return () => unsubscribe();
  }, [busId]);

  // Listen for optimized trip route from Firebase
  useEffect(() => {
    if (!busId) return;
    const routeRef = ref(db, `tripRoute/${busId}`);
    const unsubscribe = onValue(routeRef, (snapshot) => {
      if (snapshot.exists()) {
        setTripRoute(snapshot.val());
      } else {
        setTripRoute(null);
      }
    });
    return () => unsubscribe();
  }, [busId]);

  // Listen for attendance data (to mark completed stops)
  useEffect(() => {
    const today = new Date().toISOString().split('T')[0];
    const attendanceRef = ref(db, `attendance/${today}`);
    const unsubscribe = onValue(attendanceRef, (snapshot) => {
      if (snapshot.exists()) {
        setAttendanceData(snapshot.val());
      }
    });
    return () => unsubscribe();
  }, []);

  // Build ordered stops: use Firebase tripRoute if available, else nearest-neighbor
  const orderedStops = useMemo(() => {
    if (tripRoute?.stops) {
      return tripRoute.stops.sort((a, b) => a.sequence - b.sequence);
    }
    // Fallback: build from students using nearest-neighbor
    const stopsFromStudents = students
      .filter(s => s.latitude && s.longitude)
      .map(s => ({
        id: s.studentId,
        name: s.name,
        lat: s.latitude!,
        lng: s.longitude!,
        sequence: 0,
      }));

    if (stopsFromStudents.length === 0 || !location) return stopsFromStudents;

    const startLoc = { lat: location.latitude, lng: location.longitude };
    const ordered = orderStopsByNearest(startLoc, stopsFromStudents);
    return ordered.map((s, i) => ({ ...s, sequence: i + 1 }));
  }, [tripRoute, students, location]);

  // Determine which stops are completed (student is On Board or Present)
  const completedStopIds = useMemo(() => {
    const completed = new Set<string>();
    for (const stop of orderedStops) {
      const att = attendanceData[stop.id];
      if (att && (att.status === 'On Board' || att.status === 'Present')) {
        completed.add(stop.id);
      }
    }
    return completed;
  }, [orderedStops, attendanceData]);

  // Find next stop (first non-completed)
  const nextStopId = useMemo(() => {
    for (const stop of orderedStops) {
      if (!completedStopIds.has(stop.id)) return stop.id;
    }
    return null;
  }, [orderedStops, completedStopIds]);

  // Fetch route from Mapbox Directions API
  const fetchRoute = useCallback(async () => {
    if (!location || orderedStops.length === 0) return;
    setRouteLoading(true);

    const waypoints = [
      { lat: location.latitude, lng: location.longitude },
      ...orderedStops,
      SCHOOL_LOCATION,
    ];

    try {
      const result = await getRoute(waypoints);
      setRouteResult(result);
    } catch (err) {
      console.error('Error fetching route:', err);
    } finally {
      setRouteLoading(false);
    }
  }, [location, orderedStops]);

  // Fetch route when location or stops change (throttled by the cache in mapbox-directions)
  useEffect(() => {
    fetchRoute();
  }, [fetchRoute]);

  // Build GeoJSON for route line
  const routeGeoJSON = useMemo(() => {
    if (!routeResult?.geometry) return null;
    return {
      type: 'Feature' as const,
      properties: {},
      geometry: {
        type: 'LineString' as const,
        coordinates: routeResult.geometry,
      },
    };
  }, [routeResult]);

  const renderMap = () => {
    if (isLoading) {
        return <Loader className="h-8 w-8 animate-spin text-muted-foreground" />
    }
    if (error) {
        return (
             <div className="flex flex-col items-center gap-2 text-destructive p-4 text-center">
                <AlertTriangle className="h-8 w-8" />
                <p className="font-semibold">{error}</p>
            </div>
        )
    }
    if (!mapboxToken || mapboxToken.includes("YOUR_MAPBOX_ACCESS_TOKEN")) {
         return (
            <div className="flex flex-col items-center gap-2 text-destructive p-4 text-center">
                <AlertTriangle className="h-8 w-8" />
                <p className="font-semibold">Mapbox Token Missing</p>
                <p className="text-sm">Please add your Mapbox access token to the `.env.local` file.</p>
            </div>
        )
    }
    if (!browserSupported) {
        return (
            <div className="flex flex-col items-center gap-2 text-destructive p-4 text-center">
                <AlertTriangle className="h-8 w-8" />
                <p className="font-semibold">Browser Not Supported</p>
                <p className="text-sm">Your browser doesn't support map rendering. Try Chrome, Firefox, or Safari.</p>
            </div>
        )
    }
    if (location) {
        return (
            <MapComponent
                {...viewState}
                onMove={(evt: any) => setViewState(evt.viewState)}
                style={{width: '100%', height: '100%'}}
                mapStyle="mapbox://styles/mapbox/streets-v12"
                mapboxAccessToken={mapboxToken}
                attributionControl={false}
            >
                <NavigationControlComponent position="top-right" style={{marginTop: 10, marginRight: 10}} />

                {/* Route polyline */}
                {routeGeoJSON && (
                    <SourceComponent id="route-line" type="geojson" data={routeGeoJSON}>
                        <LayerComponent
                            id="route-line-bg"
                            type="line"
                            paint={{
                                'line-color': '#94a3b8',
                                'line-width': 8,
                                'line-opacity': 0.4,
                            }}
                        />
                        <LayerComponent
                            id="route-line-main"
                            type="line"
                            paint={{
                                'line-color': '#3b82f6',
                                'line-width': 4,
                                'line-opacity': 0.9,
                            }}
                        />
                    </SourceComponent>
                )}

                {/* Bus Marker */}
                <MarkerComponent longitude={location.longitude} latitude={location.latitude}>
                    <div className="relative group cursor-pointer">
                        <div className="absolute inset-0 animate-ping bg-blue-500/30 rounded-full scale-150"></div>
                        <div className="relative bg-blue-600 text-white rounded-full p-2.5 shadow-lg transform transition-transform group-hover:scale-110 border-2 border-white">
                            <Bus className="h-5 w-5" />
                        </div>
                        <div className="absolute bottom-full left-1/2 transform -translate-x-1/2 mb-2 px-2 py-1 bg-popover text-popover-foreground text-xs rounded shadow-lg opacity-0 group-hover:opacity-100 transition-opacity whitespace-nowrap pointer-events-none z-30">
                            Bus Location
                        </div>
                    </div>
                </MarkerComponent>
                
                {/* Student Stop Markers (solid circles) */}
                {orderedStops.map((stop) => {
                    const isCompleted = completedStopIds.has(stop.id);
                    const isNext = stop.id === nextStopId;

                    return (
                        <MarkerComponent key={stop.id} longitude={stop.lng} latitude={stop.lat}>
                            <div className="relative group cursor-pointer flex flex-col items-center">
                                {/* Pulsing ring for next stop */}
                                {isNext && (
                                    <div className="absolute inset-0 animate-ping bg-green-400/40 rounded-full scale-[2]"></div>
                                )}
                                {/* Solid circle stop marker */}
                                <div className={`
                                    relative flex items-center justify-center rounded-full shadow-md border-2 transition-all
                                    ${isCompleted 
                                        ? 'w-7 h-7 bg-gray-300 border-gray-400 text-gray-500' 
                                        : isNext
                                            ? 'w-9 h-9 bg-green-500 border-green-600 text-white scale-110'
                                            : 'w-8 h-8 bg-white border-blue-500 text-blue-700'}
                                `}>
                                    {isCompleted ? (
                                        <CheckCircle className="h-4 w-4" />
                                    ) : (
                                        <span className="text-xs font-bold">{stop.sequence}</span>
                                    )}
                                </div>
                                {/* Tooltip */}
                                <div className="absolute top-full mt-1 px-2 py-1 bg-popover text-popover-foreground text-xs rounded shadow-lg opacity-0 group-hover:opacity-100 transition-opacity whitespace-nowrap pointer-events-none z-20">
                                    {stop.name}
                                    {routeResult?.stopETAs && routeResult.stopETAs[stop.sequence] !== undefined && (
                                        <span className="ml-1 text-muted-foreground">
                                            · {routeResult.stopETAs[stop.sequence]} min
                                        </span>
                                    )}
                                </div>
                            </div>
                        </MarkerComponent>
                    );
                })}

                {/* School Marker */}
                <MarkerComponent longitude={SCHOOL_LOCATION.lng} latitude={SCHOOL_LOCATION.lat}>
                    <div className="relative group cursor-pointer">
                        <div className="relative bg-amber-500 text-white rounded-lg p-2 shadow-lg border-2 border-amber-600">
                            <Home className="h-5 w-5" />
                        </div>
                        <div className="absolute bottom-full left-1/2 transform -translate-x-1/2 mb-2 px-2 py-1 bg-popover text-popover-foreground text-xs rounded shadow-lg opacity-0 group-hover:opacity-100 transition-opacity whitespace-nowrap pointer-events-none z-30">
                            🏫 School
                        </div>
                    </div>
                </MarkerComponent>
            </MapComponent>
        )
    }
    return <p className="text-muted-foreground">No location data.</p>;
  }

  return (
    <Card className="shadow-sm">
      <CardHeader className="pb-3">
        <div className="flex items-center justify-between">
            <div className="flex items-center gap-3">
              <div className="p-2 bg-primary/10 rounded-lg">
                <Navigation className="h-5 w-5 text-primary" />
              </div>
              <div>
                <CardTitle className="text-xl">Route Overview</CardTitle>
                <CardDescription className="text-sm mt-1">
                    Live route with stops &amp; ETAs
                </CardDescription>
              </div>
            </div>
            {routeResult && (
                <Badge variant="outline" className="text-xs px-2 py-1">
                    <Clock className="h-3 w-3 mr-1" />
                    {Math.round(routeResult.totalDuration / 60)} min · {(routeResult.totalDistance / 1000).toFixed(1)} km
                </Badge>
            )}
        </div>
      </CardHeader>
      <CardContent>
        <div className="aspect-video w-full rounded-lg overflow-hidden border-2 bg-muted flex items-center justify-center mb-4 shadow-inner">
          {renderMap()}
        </div>

        {/* Stop List with ETAs */}
        <h4 className="font-semibold mb-2 text-sm flex items-center gap-2">
            <MapIcon className="h-4 w-4 text-primary" />
            Stop Sequence
            {routeLoading && <Loader className="h-3 w-3 animate-spin text-muted-foreground" />}
        </h4>
        <ScrollArea className="h-[200px] w-full rounded-md border p-2">
            <ul className="space-y-2">
                {orderedStops.map((stop) => {
                    const isCompleted = completedStopIds.has(stop.id);
                    const isNext = stop.id === nextStopId;
                    const etaMinutes = routeResult?.stopETAs?.[stop.sequence];

                    return (
                        <li 
                            key={stop.id} 
                            className={`
                                flex items-center gap-3 text-xs p-2 rounded-md transition-colors
                                ${isCompleted ? 'bg-gray-50 dark:bg-gray-900/50 opacity-60' : ''}
                                ${isNext ? 'bg-green-50 dark:bg-green-950/30 border border-green-200 dark:border-green-800' : ''}
                            `}
                        >
                            {/* Sequence badge */}
                            <span className={`
                                flex items-center justify-center h-6 w-6 rounded-full font-bold text-xs flex-shrink-0
                                ${isCompleted 
                                    ? 'bg-gray-200 dark:bg-gray-700 text-gray-500' 
                                    : isNext
                                        ? 'bg-green-500 text-white'
                                        : 'bg-primary text-primary-foreground'}
                            `}>
                                {isCompleted ? <CheckCircle className="h-3 w-3" /> : stop.sequence}
                            </span>

                            {/* Name */}
                            <div className="flex-1 min-w-0">
                                <p className={`font-semibold ${isCompleted ? 'line-through text-muted-foreground' : ''}`}>
                                    {stop.name}
                                    {isNext && <span className="ml-1 text-green-600 font-normal">(Next)</span>}
                                </p>
                            </div>

                            {/* ETA */}
                            <div className="flex items-center gap-1 text-muted-foreground flex-shrink-0">
                                <Clock className="h-3 w-3" />
                                <span>
                                    {isCompleted 
                                        ? 'Done' 
                                        : etaMinutes !== undefined 
                                            ? `${etaMinutes} min`
                                            : '—'}
                                </span>
                            </div>
                        </li>
                    );
                })}

                {/* School (final destination) */}
                <li className="flex items-center gap-3 text-xs p-2 rounded-md bg-amber-50/50 dark:bg-amber-950/20 border border-amber-200/50 dark:border-amber-800/50">
                    <span className="flex items-center justify-center h-6 w-6 rounded-full bg-amber-500 text-white font-bold text-xs flex-shrink-0">
                        <Home className="h-3 w-3" />
                    </span>
                    <div className="flex-1">
                        <p className="font-semibold">🏫 School</p>
                    </div>
                    <div className="flex items-center gap-1 text-muted-foreground flex-shrink-0">
                        <Clock className="h-3 w-3" />
                        <span>
                            {routeResult?.stopETAs && routeResult.stopETAs.length > 0
                                ? `${routeResult.stopETAs[routeResult.stopETAs.length - 1]} min`
                                : '—'}
                        </span>
                    </div>
                </li>
            </ul>
        </ScrollArea>
      </CardContent>
    </Card>
  );
}

export const RouteMapCard = React.memo(RouteMapCardComponent);
