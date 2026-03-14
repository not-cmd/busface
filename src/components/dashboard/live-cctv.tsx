'use client';

import { useState, useRef, useEffect } from 'react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Video, AlertTriangle, WifiOff, Wifi } from 'lucide-react';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';

interface LiveCCTVProps {
    busId: string;
    ipCamUrl?: string;
}

export function LiveCCTV({ busId, ipCamUrl }: LiveCCTVProps) {
    const [isConnected, setIsConnected] = useState(false);
    const [isConnecting, setIsConnecting] = useState(true);
    const [error, setError] = useState<Error | null>(null);
    const imgRef = useRef<HTMLImageElement | null>(null);

    const streamUrl = ipCamUrl || `http://192.168.1.25:81/stream`;

    const connect = () => {
        setIsConnecting(true);
        setError(null);
        setIsConnected(false);

        // For MJPEG streams, simply setting the img src triggers the connection.
        // The onLoad / onError events tell us whether it worked.
        if (imgRef.current) {
            // Bust cache with a timestamp to force reconnect
            imgRef.current.src = `${streamUrl}${streamUrl.includes('?') ? '&' : '?'}t=${Date.now()}`;
        }
    };

    const handleLoad = () => {
        setIsConnected(true);
        setIsConnecting(false);
        setError(null);
    };

    const handleError = () => {
        setIsConnected(false);
        setIsConnecting(false);
        setError(new Error('Failed to connect to CCTV stream. Check camera connection and ensure you are on the same network.'));
    };

    // Auto-connect on mount
    useEffect(() => {
        // Small delay to let the img ref attach
        const timer = setTimeout(connect, 500);
        return () => clearTimeout(timer);
    }, [streamUrl]);

    return (
        <Card className="lg:col-span-2">
            <CardHeader>
                <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                        <Video className="h-6 w-6 text-primary" />
                        <CardTitle>Live CCTV Feed</CardTitle>
                    </div>
                    <div className="flex items-center gap-2">
                        {isConnected ? (
                            <>
                                <Wifi className="h-4 w-4 text-green-600" />
                                <Badge variant="default" className="bg-green-600">
                                    LIVE
                                </Badge>
                            </>
                        ) : (
                            <>
                                <WifiOff className="h-4 w-4 text-muted-foreground" />
                                <Badge variant={isConnecting ? 'secondary' : 'destructive'}>
                                    {isConnecting ? 'Connecting...' : 'Disconnected'}
                                </Badge>
                            </>
                        )}
                    </div>
                </div>
                <CardDescription>Real-time video surveillance feed from Bus {busId}</CardDescription>
            </CardHeader>
            <CardContent>
                <div className="relative group">
                    {/* MJPEG stream rendered as an <img> — the browser natively handles the 
                        multipart/x-mixed-replace content type and keeps redrawing frames */}
                    <img
                        ref={imgRef}
                        className={`w-full aspect-video rounded-md bg-black object-cover ${!isConnected ? 'hidden' : ''}`}
                        alt="Live CCTV Feed"
                        onLoad={handleLoad}
                        onError={handleError}
                    />

                    {/* LIVE indicator overlay */}
                    {isConnected && (
                        <div className="absolute top-2 left-2 flex items-center gap-2 bg-red-600/90 text-white px-3 py-1 rounded-md text-sm font-semibold">
                            <div className="w-2 h-2 bg-white rounded-full animate-pulse"></div>
                            LIVE
                        </div>
                    )}

                    {error && (
                        <div className="aspect-video rounded-md bg-black flex flex-col items-center justify-center">
                            <WifiOff className="h-12 w-12 text-red-500 mb-4" />
                            <Alert variant="destructive" className="max-w-sm">
                                <AlertTriangle className="h-4 w-4" />
                                <AlertTitle>Connection Error</AlertTitle>
                                <AlertDescription>
                                    {error.message}
                                </AlertDescription>
                            </Alert>
                            <Button onClick={connect} className="mt-4">
                                Try Again
                            </Button>
                        </div>
                    )}

                    {isConnecting && !error && !isConnected && (
                        <div className="aspect-video rounded-md bg-black flex flex-col items-center justify-center">
                            <div className="animate-spin rounded-full h-12 w-12 border-t-2 border-b-2 border-primary"></div>
                            <p className="text-sm text-muted-foreground mt-4">Connecting to camera...</p>
                        </div>
                    )}
                </div>
            </CardContent>
        </Card>
    );
}