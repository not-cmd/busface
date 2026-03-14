'use client';

import { useState, useEffect, useMemo, useCallback } from 'react';
import dynamic from 'next/dynamic';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { ScrollArea } from '@/components/ui/scroll-area';
import { 
  Bus, MapPin, Loader, AlertTriangle, Clock, Home, CheckCircle, 
  GraduationCap, UserX, ShieldCheck, Phone 
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { db } from '@/lib/firebase';
import { ref, onValue } from 'firebase/database';
import { getRoute, type RouteResult } from '@/lib/mapbox-directions';
import type { StudentJson as StudentType, Bus as BusType } from '@/lib/data';

const MapComponent = dynamic(() => import('react-map-gl').then(mod => mod.Map || mod.default), { 
  ssr: false,
  loading: () => <div className="flex items-center justify-center h-full"><Loader className="h-8 w-8 animate-spin" /></div>
});

const MarkerComponent = dynamic(() => import('react-map-gl').then(mod => mod.Marker), { ssr: false });
const NavigationControlComponent = dynamic(() => import('react-map-gl').then(mod => mod.NavigationControl), { ssr: false });
const SourceComponent = dynamic(() => import('react-map-gl').then(mod => mod.Source), { ssr: false });
const LayerComponent = dynamic(() => import('react-map-gl').then(mod => mod.Layer), { ssr: false });

const SCHOOL_LOCATION = { lat: 19.0176, lng: 72.8562 };

interface ParentTrackingCardProps {
  student: StudentType;
  bus: BusType;
  tripActive: boolean;
  etaToPickup: number | null;
  etaToSchool: number | null;
  distanceToPickup: number | null;
}

interface BusLocation {
  latitude: number;
  longitude: number;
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
}

const isBrowserSupported = () => {
  if (typeof window === 'undefined') return false;
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl') || canvas.getContext('experimental-webgl');
    return !!gl && typeof Worker !== 'undefined' && typeof ArrayBuffer !== 'undefined';
  } catch { return false; }
};

export function ParentTrackingCard({ 
  student, bus, tripActive, etaToPickup, etaToSchool, distanceToPickup 
}: ParentTrackingCardProps) {
  const [busLocation, setBusLocation] = useState<BusLocation | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [browserSupported, setBrowserSupported] = useState(true);
  const [viewState, setViewState] = useState({
    latitude: 19.0760,
    longitude: 72.8777,
    zoom: 12,
  });

  const [tripRoute, setTripRoute] = useState<TripRouteData | null>(null);
  const [routeResult, setRouteResult] = useState<RouteResult | null>(null);

  const mapboxToken = process.env.NEXT_PUBLIC_MAPBOX_ACCESS_TOKEN;
  const isOnBoard = student.status === 'On Board';
  const isPresent = student.status === 'Present';
  const isAbsent = student.status === 'Absent' || student.status === 'Confirmed Absent';

  useEffect(() => { setBrowserSupported(isBrowserSupported()); }, []);

  // Listen for bus location
  useEffect(() => {
    if (!student.busId) return;
    setIsLoading(true);
    const busLocRef = ref(db, `busLocations/${student.busId}`);
    const unsubscribe = onValue(busLocRef, (snapshot) => {
      setIsLoading(false);
      const data = snapshot.val();
      if (data) {
        setBusLocation({ latitude: data.latitude, longitude: data.longitude });
        setViewState(prev => ({ ...prev, latitude: data.latitude, longitude: data.longitude, zoom: 14 }));
      } else {
        setBusLocation(null);
      }
    }, () => { setIsLoading(false); });
    return () => unsubscribe();
  }, [student.busId]);

  // Listen for trip route
  useEffect(() => {
    if (!student.busId) return;
    const routeRef = ref(db, `tripRoute/${student.busId}`);
    const unsubscribe = onValue(routeRef, (snapshot) => {
      if (snapshot.exists()) {
        setTripRoute(snapshot.val());
      } else {
        setTripRoute(null);
      }
    });
    return () => unsubscribe();
  }, [student.busId]);

  // Ordered stops
  const orderedStops = useMemo(() => {
    if (!tripRoute?.stops) return [];
    return [...tripRoute.stops].sort((a, b) => a.sequence - b.sequence);
  }, [tripRoute]);

  // Find child's stop
  const childStop = useMemo(() => {
    return orderedStops.find(s => s.id === student.studentId) || null;
  }, [orderedStops, student.studentId]);

  const childStopIndex = useMemo(() => {
    return orderedStops.findIndex(s => s.id === student.studentId);
  }, [orderedStops, student.studentId]);

  // Fetch route
  const fetchRoute = useCallback(async () => {
    if (!busLocation || orderedStops.length === 0) return;

    const waypoints = [
      { lat: busLocation.latitude, lng: busLocation.longitude },
      ...orderedStops,
      SCHOOL_LOCATION,
    ];

    try {
      const result = await getRoute(waypoints);
      setRouteResult(result);
    } catch (err) {
      console.error('Error fetching route:', err);
    }
  }, [busLocation, orderedStops]);

  useEffect(() => { fetchRoute(); }, [fetchRoute]);

  // Route GeoJSON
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

  // === STATE 3: No trip, student is present ===
  if (!tripActive && isPresent) {
    return (
      <Card className="shadow-sm overflow-hidden">
        <div className="bg-gradient-to-br from-green-50 via-emerald-50 to-teal-50 dark:from-green-950/40 dark:via-emerald-950/30 dark:to-teal-950/20 p-8">
          <div className="flex flex-col items-center text-center gap-4">
            <div className="p-4 bg-green-100 dark:bg-green-900/50 rounded-full">
              <ShieldCheck className="h-12 w-12 text-green-600 dark:text-green-400" />
            </div>
            <div>
              <h3 className="text-2xl font-bold text-green-800 dark:text-green-300">
                Your ward is safe with us
              </h3>
              <p className="text-green-600 dark:text-green-400 mt-2 text-base">
                {student.name} has arrived at school safely.
              </p>
            </div>
            <Badge className="bg-green-100 text-green-700 border-green-300 dark:bg-green-900 dark:text-green-300 dark:border-green-700 text-sm px-4 py-1.5">
              <GraduationCap className="h-4 w-4 mr-2" />
              At School · {bus.name}
            </Badge>
          </div>
        </div>
      </Card>
    );
  }

  // === STATE 4: No trip, student is absent ===
  if (!tripActive && isAbsent) {
    return (
      <Card className="shadow-sm overflow-hidden">
        <div className="bg-gradient-to-br from-orange-50 via-amber-50 to-yellow-50 dark:from-orange-950/40 dark:via-amber-950/30 dark:to-yellow-950/20 p-8">
          <div className="flex flex-col items-center text-center gap-4">
            <div className="p-4 bg-orange-100 dark:bg-orange-900/50 rounded-full">
              <UserX className="h-12 w-12 text-orange-600 dark:text-orange-400" />
            </div>
            <div>
              <h3 className="text-2xl font-bold text-orange-800 dark:text-orange-300">
                Your child was marked absent today
              </h3>
              <p className="text-orange-600 dark:text-orange-400 mt-2 text-base">
                {student.name} was not on the bus today. If this is unexpected, please contact the school.
              </p>
            </div>
            <Button variant="outline" className="border-orange-300 text-orange-700 hover:bg-orange-100 dark:border-orange-700 dark:text-orange-300 dark:hover:bg-orange-900/50">
              <Phone className="h-4 w-4 mr-2" />
              Contact School
            </Button>
          </div>
        </div>
      </Card>
    );
  }

  // === STATE 3B: No trip, bus offline, default state ===
  if (!tripActive && !busLocation) {
    return (
      <Card className="shadow-sm overflow-hidden">
        <div className="bg-gradient-to-br from-slate-50 via-gray-50 to-zinc-50 dark:from-slate-950/40 dark:via-gray-950/30 dark:to-zinc-950/20 p-8">
          <div className="flex flex-col items-center text-center gap-4">
            <div className="p-4 bg-slate-100 dark:bg-slate-800 rounded-full">
              <Bus className="h-12 w-12 text-slate-500" />
            </div>
            <div>
              <h3 className="text-xl font-bold text-slate-700 dark:text-slate-300">
                No active trip at the moment
              </h3>
              <p className="text-slate-500 mt-2">
                You'll see live tracking here once {bus.name} starts its route.
              </p>
            </div>
          </div>
        </div>
      </Card>
    );
  }

  // === STATES 1 & 2: Trip active — Uber-style navigating view ===
  const renderMap = () => {
    if (isLoading) {
      return (
        <div className="flex flex-col items-center gap-2 text-muted-foreground">
          <Loader className="h-8 w-8 animate-spin" />
          <p>Connecting to live tracking...</p>
        </div>
      );
    }
    if (!mapboxToken || mapboxToken.includes("YOUR_MAPBOX_ACCESS_TOKEN")) {
      return (
        <div className="flex flex-col items-center gap-2 text-destructive p-4 text-center">
          <AlertTriangle className="h-8 w-8" />
          <p className="font-semibold">Mapbox Token Missing</p>
        </div>
      );
    }
    if (!browserSupported) {
      return (
        <div className="flex flex-col items-center gap-2 text-destructive p-4 text-center">
          <AlertTriangle className="h-8 w-8" />
          <p className="font-semibold">Browser Not Supported</p>
        </div>
      );
    }
    if (!busLocation) {
      return (
        <div className="flex flex-col items-center gap-2 text-muted-foreground">
          <MapPin className="h-8 w-8" />
          <p>Waiting for bus location...</p>
        </div>
      );
    }

    return (
      <MapComponent
        {...viewState}
        onMove={(evt: any) => setViewState(evt.viewState)}
        style={{ width: '100%', height: '100%' }}
        mapStyle="mapbox://styles/mapbox/streets-v12"
        mapboxAccessToken={mapboxToken}
        attributionControl={false}
      >
        <NavigationControlComponent position="top-right" style={{ marginTop: 10, marginRight: 10 }} />

        {/* Route polyline */}
        {routeGeoJSON && (
          <SourceComponent id="parent-route" type="geojson" data={routeGeoJSON}>
            <LayerComponent
              id="parent-route-bg"
              type="line"
              paint={{
                'line-color': '#94a3b8',
                'line-width': 7,
                'line-opacity': 0.3,
              }}
            />
            <LayerComponent
              id="parent-route-main"
              type="line"
              paint={{
                'line-color': isOnBoard ? '#10b981' : '#3b82f6',
                'line-width': 4,
                'line-opacity': 0.9,
              }}
            />
          </SourceComponent>
        )}

        {/* Bus Marker */}
        <MarkerComponent longitude={busLocation.longitude} latitude={busLocation.latitude}>
          <div className="relative group cursor-pointer">
            <div className="absolute inset-0 animate-ping bg-blue-500/30 rounded-full scale-150"></div>
            <div className="relative bg-blue-600 text-white rounded-full p-2.5 shadow-lg border-2 border-white">
              <Bus className="h-5 w-5" />
            </div>
          </div>
        </MarkerComponent>

        {/* Stop markers */}
        {orderedStops.map((stop) => {
          const isChild = stop.id === student.studentId;
          return (
            <MarkerComponent key={stop.id} longitude={stop.lng} latitude={stop.lat}>
              <div className="relative flex flex-col items-center">
                {isChild && (
                  <div className="absolute inset-0 animate-ping bg-green-400/40 rounded-full scale-[2.5]"></div>
                )}
                <div className={`
                  relative flex items-center justify-center rounded-full shadow-md border-2 transition-all
                  ${isChild
                    ? 'w-10 h-10 bg-green-500 border-green-600 text-white'
                    : 'w-6 h-6 bg-white border-gray-400 text-gray-600'}
                `}>
                  {isChild ? (
                    <Home className="h-4 w-4" />
                  ) : (
                    <span className="text-[10px] font-bold">{stop.sequence}</span>
                  )}
                </div>
              </div>
            </MarkerComponent>
          );
        })}

        {/* School Marker */}
        <MarkerComponent longitude={SCHOOL_LOCATION.lng} latitude={SCHOOL_LOCATION.lat}>
          <div className="relative bg-amber-500 text-white rounded-lg p-2 shadow-lg border-2 border-amber-600">
            <GraduationCap className="h-5 w-5" />
          </div>
        </MarkerComponent>
      </MapComponent>
    );
  };

  const etaValue = isOnBoard ? etaToSchool : etaToPickup;
  const etaLabel = isOnBoard ? 'to school' : 'to pickup';

  return (
    <Card className="shadow-sm overflow-hidden">
      {/* ETA Header Banner */}
      <div className={`px-4 py-3 flex items-center justify-between ${
        isOnBoard 
          ? 'bg-gradient-to-r from-emerald-500 to-green-500 text-white' 
          : 'bg-gradient-to-r from-blue-500 to-indigo-500 text-white'
      }`}>
        <div className="flex items-center gap-3">
          <div className="p-1.5 bg-white/20 rounded-lg">
            <Bus className="h-5 w-5" />
          </div>
          <div>
            <p className="text-sm font-medium opacity-90">
              {isOnBoard ? 'Your child is on the bus' : 'Bus en route to pickup'}
            </p>
            <p className="text-lg font-bold">
              {etaValue != null ? `${etaValue} min ${etaLabel}` : 'Calculating...'}
            </p>
          </div>
        </div>
        <Badge className="bg-white/20 text-white border-white/30 backdrop-blur-sm animate-pulse">
          <span className="relative flex h-2 w-2 mr-2">
            <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-white opacity-75"></span>
            <span className="relative inline-flex rounded-full h-2 w-2 bg-white"></span>
          </span>
          Live
        </Badge>
      </div>

      {/* Map */}
      <div className="aspect-video w-full bg-muted flex items-center justify-center">
        {renderMap()}
      </div>

      {/* Stop List */}
      {orderedStops.length > 0 && (
        <CardContent className="pt-4">
          <h4 className="font-semibold text-sm flex items-center gap-2 mb-3">
            <MapPin className="h-4 w-4 text-primary" />
            Route Stops
            {distanceToPickup != null && (
              <Badge variant="outline" className="ml-auto text-xs">
                {distanceToPickup.toFixed(1)} km away
              </Badge>
            )}
          </h4>
          <ScrollArea className="max-h-[180px] w-full rounded-md border">
            <ul className="p-2 space-y-1.5">
              {orderedStops.map((stop) => {
                const isChild = stop.id === student.studentId;
                const etaForStop = routeResult?.stopETAs?.[stop.sequence];
                
                return (
                  <li
                    key={stop.id}
                    className={`
                      flex items-center gap-3 text-xs p-2 rounded-md
                      ${isChild ? 'bg-green-50 dark:bg-green-950/30 border border-green-200 dark:border-green-800' : ''}
                    `}
                  >
                    <span className={`
                      flex items-center justify-center h-5 w-5 rounded-full font-bold text-[10px] flex-shrink-0
                      ${isChild 
                        ? 'bg-green-500 text-white' 
                        : 'bg-gray-200 dark:bg-gray-700 text-gray-600 dark:text-gray-300'}
                    `}>
                      {stop.sequence}
                    </span>
                    <div className="flex-1 min-w-0">
                      <p className={`font-medium truncate ${isChild ? 'text-green-700 dark:text-green-300' : ''}`}>
                        {stop.name}
                        {isChild && <span className="ml-1 text-green-500 font-normal">(Your child)</span>}
                      </p>
                    </div>
                    <div className="flex items-center gap-1 text-muted-foreground flex-shrink-0">
                      <Clock className="h-3 w-3" />
                      <span>{etaForStop !== undefined ? `${etaForStop} min` : '—'}</span>
                    </div>
                  </li>
                );
              })}
              {/* School */}
              <li className="flex items-center gap-3 text-xs p-2 rounded-md bg-amber-50/50 dark:bg-amber-950/20">
                <span className="flex items-center justify-center h-5 w-5 rounded-full bg-amber-500 text-white flex-shrink-0">
                  <GraduationCap className="h-3 w-3" />
                </span>
                <div className="flex-1"><p className="font-medium">School</p></div>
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
      )}
    </Card>
  );
}
