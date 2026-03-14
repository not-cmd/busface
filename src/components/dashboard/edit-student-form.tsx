
'use client';

import { useState, useEffect } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import {
  Form,
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { useToast } from '@/hooks/use-toast';
import { Edit, MapPin, AlertTriangle } from 'lucide-react';
import busData from '@/lib/buses.json';
import type { StudentJson as StudentType } from '@/lib/data';
import { Checkbox } from '../ui/checkbox';
import { Textarea } from '../ui/textarea';
import { ScrollArea } from '../ui/scroll-area';
import { AddressAutocomplete } from './address-autocomplete';
import { LocationMapPreview } from './location-map-preview';
import { db } from '@/lib/firebase';
import { ref, update } from 'firebase/database';
import { isLocationServiceable, isValidIndianPincode } from '@/lib/address-utils';
import { Alert, AlertDescription } from '@/components/ui/alert';

const studentSchema = z.object({
  studentId: z.string().min(1, 'Student ID is required'),
  name: z.string().min(2, 'Name must be at least 2 characters'),
  grade: z.string().min(1, 'Grade is required'),
  school: z.string().min(1, 'School is required'),
  pincode: z.string().optional(),
  address: z.string().min(1, 'Address is required'),
  homeLocation: z.object({
    lat: z.number(),
    lng: z.number(),
  }).optional(),
  busId: z.string().min(1, 'Please select a bus'),
  profilePhotos: z.any().optional(),
  specialAttention: z.boolean().default(false),
  specialInstructions: z.string().optional(),
});

type StudentFormValues = z.infer<typeof studentSchema>;

const buses = Object.values(busData);

interface EditStudentFormProps {
  student: StudentType;
  children: React.ReactNode;
}

export function EditStudentForm({ student, children }: EditStudentFormProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [selectedLocation, setSelectedLocation] = useState<{ lat: number; lng: number; address: string } | null>(null);
  const [serviceabilityError, setServiceabilityError] = useState<string | null>(null);
  const { toast } = useToast();

  // Initialize location from student data
  useEffect(() => {
    if (isOpen && student.homeLocation) {
      setSelectedLocation({
        lat: student.homeLocation.lat,
        lng: student.homeLocation.lng,
        address: student.address,
      });
    }
  }, [isOpen, student]);

  // Handle location selection from autocomplete
  const handleLocationSelect = (location: { lat: number; lng: number; address: string }) => {
    setSelectedLocation(location);
    form.setValue('homeLocation', { lat: location.lat, lng: location.lng });
    form.setValue('address', location.address);

    // Check serviceability
    const busId = form.getValues('busId');
    if (busId) {
      const result = isLocationServiceable(busId, location.lat, location.lng);
      if (!result.serviceable) {
        setServiceabilityError(
          `This location is ${result.distanceKm} km from the bus route center (max ${result.maxRadiusKm} km). The selected area is not serviceable by this bus.`
        );
      } else {
        setServiceabilityError(null);
      }
    }
  };

  const form = useForm<StudentFormValues>({
    resolver: zodResolver(studentSchema),
    defaultValues: {
      ...student,
      pincode: (student as any).pincode || '',
      profilePhotos: undefined,
      specialAttention: student.specialAttention || false,
      specialInstructions: student.specialInstructions || '',
    },
  });

  const specialAttention = form.watch('specialAttention');
  const watchedPincode = form.watch('pincode');

  useEffect(() => {
    if (isOpen) {
      form.reset({
        ...student,
        pincode: (student as any).pincode || '',
        profilePhotos: undefined,
        specialAttention: student.specialAttention || false,
        specialInstructions: student.specialInstructions || '',
      });
      setServiceabilityError(null);
    }
  }, [student, form, isOpen]);

  const onSubmit = async (data: StudentFormValues) => {
    // Serviceability check
    if (data.homeLocation && data.busId) {
      const result = isLocationServiceable(data.busId, data.homeLocation.lat, data.homeLocation.lng);
      if (!result.serviceable) {
        setServiceabilityError(
          `This location is ${result.distanceKm} km from the bus route center (max ${result.maxRadiusKm} km). The selected area is not serviceable by this bus.`
        );
        return;
      }
    }
    setServiceabilityError(null);

    try {
      const studentRef = ref(db, `students/${data.studentId}`);
      const updates: any = {
        name: data.name,
        grade: data.grade,
        school: data.school,
        address: data.address,
        busId: data.busId,
        pincode: data.pincode || '',
        specialAttention: data.specialAttention,
        specialInstructions: data.specialInstructions || '',
      };

      // Persist coordinates
      if (data.homeLocation) {
        updates.homeLocation = data.homeLocation;
        updates.latitude = data.homeLocation.lat;
        updates.longitude = data.homeLocation.lng;
      }
      
      await update(studentRef, updates);

      toast({
        title: 'Student Updated Successfully',
        description: `${data.name}'s details have been saved.`,
        className: 'bg-accent text-accent-foreground border-accent',
      });

      setIsOpen(false);
    } catch (error) {
      console.error('Error updating student:', error);
      toast({
        variant: 'destructive',
        title: 'Update Failed',
        description: 'Could not save student data to the database.',
      });
    }
  };

  return (
    <Dialog open={isOpen} onOpenChange={setIsOpen}>
      <DialogTrigger asChild>
        {children}
      </DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Edit Student Details</DialogTitle>
          <DialogDescription>
            Update the student's information below.
          </DialogDescription>
        </DialogHeader>
        <Form {...form}>
          <form onSubmit={form.handleSubmit(onSubmit)}>
            <ScrollArea className="max-h-[70vh]">
              <div className="space-y-4 p-4">
                <FormField
                control={form.control}
                name="studentId"
                render={({ field }) => (
                    <FormItem>
                    <FormLabel>Student ID</FormLabel>
                    <FormControl>
                        <Input {...field} disabled />
                    </FormControl>
                    <FormMessage />
                    </FormItem>
                )}
                />
                <FormField
                control={form.control}
                name="name"
                render={({ field }) => (
                    <FormItem>
                    <FormLabel>Full Name</FormLabel>
                    <FormControl>
                        <Input placeholder="Jane Doe" {...field} />
                    </FormControl>
                    <FormMessage />
                    </FormItem>
                )}
                />
                <FormField
                    control={form.control}
                    name="profilePhotos"
                    render={({ field }) => (
                        <FormItem>
                            <FormLabel>Update Profile Photos</FormLabel>
                            <FormControl>
                                <Input 
                                    type="file" 
                                    accept="image/png, image/jpeg"
                                    multiple
                                    onChange={(e) => {
                                    if (e.target.files) {
                                        field.onChange(e.target.files);
                                    }
                                    }}
                                />
                            </FormControl>
                            <FormDescription>
                                Leave blank to keep the current photos.
                            </FormDescription>
                            <FormMessage />
                        </FormItem>
                    )}
                />
                <FormField
                control={form.control}
                name="grade"
                render={({ field }) => (
                    <FormItem>
                    <FormLabel>Grade</FormLabel>
                    <FormControl>
                        <Input placeholder="e.g., 5th Standard" {...field} />
                    </FormControl>
                    <FormMessage />
                    </FormItem>
                )}
                />
                <FormField
                control={form.control}
                name="busId"
                render={({ field }) => (
                    <FormItem>
                    <FormLabel>Assign Bus</FormLabel>
                    <Select onValueChange={field.onChange} defaultValue={field.value}>
                        <FormControl>
                        <SelectTrigger>
                            <SelectValue placeholder="Select a bus" />
                        </SelectTrigger>
                        </FormControl>
                        <SelectContent>
                        {buses.map((bus) => (
                            <SelectItem key={bus.busId} value={bus.busId}>
                            {bus.name}
                            </SelectItem>
                        ))}
                        </SelectContent>
                    </Select>
                    <FormMessage />
                    </FormItem>
                )}
                />
                <FormField
                control={form.control}
                name="pincode"
                render={({ field }) => (
                    <FormItem>
                    <FormLabel>Pincode</FormLabel>
                    <FormControl>
                        <Input
                          placeholder="e.g., 400001"
                          maxLength={6}
                          {...field}
                        />
                    </FormControl>
                    <FormDescription>6-digit Indian pincode to narrow address search</FormDescription>
                    <FormMessage />
                    </FormItem>
                )}
                />
                <FormField
                control={form.control}
                name="address"
                render={({ field }) => (
                    <FormItem>
                    <FormLabel>Address</FormLabel>
                    <FormControl>
                        <AddressAutocomplete
                          value={field.value}
                          onChange={field.onChange}
                          onLocationSelect={handleLocationSelect}
                          placeholder="Start typing address..."
                          pincode={isValidIndianPincode(watchedPincode || '') ? watchedPincode : undefined}
                        />
                    </FormControl>
                    <FormMessage />
                    </FormItem>
                )}
                />

                {/* Serviceability Error */}
                {serviceabilityError && (
                  <Alert variant="destructive">
                    <AlertTriangle className="h-4 w-4" />
                    <AlertDescription>{serviceabilityError}</AlertDescription>
                  </Alert>
                )}
                
                {/* Map Preview */}
                {selectedLocation && (
                  <div className="space-y-2">
                    <div className="flex items-center gap-2 text-sm text-muted-foreground">
                      <MapPin className="h-4 w-4 text-primary" />
                      <span>Home location preview</span>
                    </div>
                    <LocationMapPreview location={selectedLocation} height="180px" />
                  </div>
                )}
                <FormField
                control={form.control}
                name="school"
                render={({ field }) => (
                    <FormItem>
                    <FormLabel>School</FormLabel>
                    <FormControl>
                        <Input {...field} disabled />
                    </FormControl>
                    <FormMessage />
                    </FormItem>
                )}
                />
                <FormField
                control={form.control}
                name="specialAttention"
                render={({ field }) => (
                    <FormItem className="flex flex-row items-start space-x-3 space-y-0 rounded-md border p-4 shadow">
                    <FormControl>
                        <Checkbox
                        checked={field.value}
                        onCheckedChange={field.onChange}
                        />
                    </FormControl>
                    <div className="space-y-1 leading-none">
                        <FormLabel>
                        Requires Special Attention
                        </FormLabel>
                        <FormDescription>
                        Check this if the student needs special monitoring.
                        </FormDescription>
                    </div>
                    </FormItem>
                )}
                />
                {specialAttention && (
                <FormField
                    control={form.control}
                    name="specialInstructions"
                    render={({ field }) => (
                    <FormItem>
                        <FormLabel>Special Instructions / Medical Conditions</FormLabel>
                        <FormControl>
                        <Textarea
                            placeholder="e.g., Allergic to peanuts. Carries an EpiPen."
                            {...field}
                            value={field.value ?? ''}
                        />
                        </FormControl>
                        <FormMessage />
                    </FormItem>
                    )}
                />
                )}
                </div>
            </ScrollArea>
            <DialogFooter className="pt-4 px-4">
              <Button type="submit">Save Changes</Button>
            </DialogFooter>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  );
}
