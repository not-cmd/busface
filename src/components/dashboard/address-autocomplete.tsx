'use client';

import { useState, useEffect, useRef } from 'react';
import { Input } from '@/components/ui/input';
import { MapPin, Loader2, X, Globe } from 'lucide-react';
import { cn } from '@/lib/utils';

interface AddressSuggestion {
  id: string;
  place_name: string;
  center: [number, number]; // [longitude, latitude]
  text: string;
  source?: 'mapbox' | 'nominatim';
}

interface AddressAutocompleteProps {
  value: string;
  onChange: (value: string) => void;
  onLocationSelect?: (location: { lat: number; lng: number; address: string }) => void;
  placeholder?: string;
  className?: string;
  pincode?: string; // Optional pincode to narrow search
}

// Mumbai center for proximity bias
const MUMBAI_CENTER = { lng: 72.8777, lat: 19.0760 };

export function AddressAutocomplete({
  value,
  onChange,
  onLocationSelect,
  placeholder = "Start typing an address...",
  className,
  pincode,
}: AddressAutocompleteProps) {
  const [suggestions, setSuggestions] = useState<AddressSuggestion[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [showSuggestions, setShowSuggestions] = useState(false);
  const [selectedIndex, setSelectedIndex] = useState(-1);
  const debounceTimer = useRef<NodeJS.Timeout>();
  const containerRef = useRef<HTMLDivElement>(null);
  
  const mapboxToken = process.env.NEXT_PUBLIC_MAPBOX_ACCESS_TOKEN;

  // Close suggestions when clicking outside
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setShowSuggestions(false);
      }
    };

    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  // Fetch suggestions from Mapbox Geocoding API (biased to India/Mumbai + pincode)
  const fetchMapboxSuggestions = async (query: string): Promise<AddressSuggestion[]> => {
    if (!mapboxToken) return [];

    try {
      // Append pincode to query for better results
      const searchQuery = pincode ? `${query}, ${pincode}, India` : query;

      const response = await fetch(
        `https://api.mapbox.com/geocoding/v5/mapbox.places/${encodeURIComponent(searchQuery)}.json?` +
        `access_token=${mapboxToken}&` +
        `types=address,place,locality,neighborhood,poi,region,district,postcode&` +
        `country=in&` +
        `proximity=${MUMBAI_CENTER.lng},${MUMBAI_CENTER.lat}&` +
        `limit=5&` +
        `autocomplete=true`
      );

      if (response.ok) {
        const data = await response.json();
        let features = data.features || [];

        // If pincode provided, filter to only results containing that pincode or nearby
        if (pincode && features.length > 0) {
          const pincodeFiltered = features.filter((f: any) =>
            f.place_name?.includes(pincode) ||
            f.context?.some((c: any) => c.text === pincode)
          );
          // Use filtered results if available, otherwise keep all Indian results
          if (pincodeFiltered.length > 0) {
            features = pincodeFiltered;
          }
        }

        return features.map((f: any) => ({
          ...f,
          source: 'mapbox' as const,
        }));
      }
    } catch (error) {
      console.error('Error fetching Mapbox suggestions:', error);
    }
    return [];
  };

  // Fetch suggestions from OpenStreetMap Nominatim (fallback)
  const fetchNominatimSuggestions = async (query: string): Promise<AddressSuggestion[]> => {
    try {
      // Append pincode for narrower search
      const searchQuery = pincode ? `${query}, ${pincode}` : query;

      const params = new URLSearchParams({
        q: searchQuery,
        format: 'json',
        addressdetails: '1',
        limit: '5',
        countrycodes: 'in',
        bounded: '0',
      });

      // If pincode is provided, add a tighter viewbox around Mumbai
      if (pincode) {
        params.set('viewbox', `${MUMBAI_CENTER.lng - 0.15},${MUMBAI_CENTER.lat + 0.15},${MUMBAI_CENTER.lng + 0.15},${MUMBAI_CENTER.lat - 0.15}`);
        params.set('bounded', '1');
      } else {
        params.set('viewbox', `${MUMBAI_CENTER.lng - 0.5},${MUMBAI_CENTER.lat + 0.5},${MUMBAI_CENTER.lng + 0.5},${MUMBAI_CENTER.lat - 0.5}`);
      }

      const response = await fetch(
        `https://nominatim.openstreetmap.org/search?${params.toString()}`,
        {
          headers: {
            'Accept': 'application/json',
          },
        }
      );

      if (response.ok) {
        const data = await response.json();

        // Filter results by pincode if provided
        let filtered = data;
        if (pincode) {
          const pincodeMatches = data.filter((item: any) =>
            item.display_name?.includes(pincode) ||
            item.address?.postcode === pincode
          );
          if (pincodeMatches.length > 0) {
            filtered = pincodeMatches;
          }
        }

        return filtered.map((item: any) => ({
          id: `nominatim-${item.place_id}`,
          place_name: item.display_name,
          center: [parseFloat(item.lon), parseFloat(item.lat)] as [number, number],
          text: item.display_name.split(',')[0],
          source: 'nominatim' as const,
        }));
      }
    } catch (error) {
      console.error('Error fetching Nominatim suggestions:', error);
    }
    return [];
  };

  // Combined fetch with Nominatim fallback
  const fetchSuggestions = async (query: string) => {
    if (!query || query.length < 3) {
      setSuggestions([]);
      return;
    }

    setIsLoading(true);

    try {
      // First, try Mapbox
      const mapboxResults = await fetchMapboxSuggestions(query);

      if (mapboxResults.length > 0) {
        setSuggestions(mapboxResults);
        setShowSuggestions(true);
      } else {
        // Fallback to Nominatim when Mapbox returns no results
        const nominatimResults = await fetchNominatimSuggestions(query);
        setSuggestions(nominatimResults);
        setShowSuggestions(true);
      }
    } catch (error) {
      console.error('Error fetching address suggestions:', error);
      setSuggestions([]);
    } finally {
      setIsLoading(false);
    }
  };

  // Debounced search
  const handleInputChange = (newValue: string) => {
    onChange(newValue);
    setSelectedIndex(-1);

    if (debounceTimer.current) {
      clearTimeout(debounceTimer.current);
    }

    debounceTimer.current = setTimeout(() => {
      fetchSuggestions(newValue);
    }, 300);
  };

  // Handle suggestion selection
  const handleSuggestionClick = (suggestion: AddressSuggestion) => {
    onChange(suggestion.place_name);
    setShowSuggestions(false);
    setSuggestions([]);
    
    if (onLocationSelect) {
      onLocationSelect({
        lat: suggestion.center[1],
        lng: suggestion.center[0],
        address: suggestion.place_name,
      });
    }
  };

  // Keyboard navigation
  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (!showSuggestions || suggestions.length === 0) return;

    switch (e.key) {
      case 'ArrowDown':
        e.preventDefault();
        setSelectedIndex(prev => 
          prev < suggestions.length - 1 ? prev + 1 : prev
        );
        break;
      case 'ArrowUp':
        e.preventDefault();
        setSelectedIndex(prev => prev > 0 ? prev - 1 : -1);
        break;
      case 'Enter':
        e.preventDefault();
        if (selectedIndex >= 0 && selectedIndex < suggestions.length) {
          handleSuggestionClick(suggestions[selectedIndex]);
        }
        break;
      case 'Escape':
        setShowSuggestions(false);
        break;
    }
  };

  const handleClear = () => {
    onChange('');
    setSuggestions([]);
    setShowSuggestions(false);
  };

  return (
    <div ref={containerRef} className="relative">
      <div className="relative">
        <MapPin className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
        <Input
          value={value}
          onChange={(e) => handleInputChange(e.target.value)}
          onKeyDown={handleKeyDown}
          onFocus={() => {
            if (suggestions.length > 0) setShowSuggestions(true);
          }}
          placeholder={pincode ? `Search in ${pincode}...` : placeholder}
          className={cn("pl-10 pr-10 h-11", className)}
        />
        {isLoading && (
          <Loader2 className="absolute right-3 top-1/2 -translate-y-1/2 h-4 w-4 animate-spin text-muted-foreground" />
        )}
        {!isLoading && value && (
          <button
            type="button"
            onClick={handleClear}
            className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
          >
            <X className="h-4 w-4" />
          </button>
        )}
      </div>

      {/* Suggestions Dropdown */}
      {showSuggestions && suggestions.length > 0 && (
        <div className="absolute z-50 w-full mt-1 bg-background border rounded-lg shadow-lg max-h-[300px] overflow-y-auto">
          {suggestions.map((suggestion, index) => (
            <button
              key={suggestion.id}
              type="button"
              onClick={() => handleSuggestionClick(suggestion)}
              className={cn(
                "w-full px-4 py-3 text-left hover:bg-accent transition-colors flex items-start gap-3",
                index === selectedIndex && "bg-accent",
                index > 0 && "border-t"
              )}
            >
              <MapPin className="h-4 w-4 mt-0.5 text-primary flex-shrink-0" />
              <div className="flex-1 min-w-0">
                <div className="font-medium text-sm truncate flex items-center gap-1.5">
                  {suggestion.text}
                  {suggestion.source === 'nominatim' && (
                    <Globe className="h-3 w-3 text-muted-foreground flex-shrink-0" />
                  )}
                </div>
                <div className="text-xs text-muted-foreground truncate">
                  {suggestion.place_name}
                </div>
              </div>
            </button>
          ))}
        </div>
      )}

      {/* No results message */}
      {showSuggestions && !isLoading && value.length >= 3 && suggestions.length === 0 && (
        <div className="absolute z-50 w-full mt-1 bg-background border rounded-lg shadow-lg p-4 text-sm text-muted-foreground text-center">
          No addresses found{pincode ? ` in pincode ${pincode}` : ''}. Try a different search term.
        </div>
      )}
    </div>
  );
}
