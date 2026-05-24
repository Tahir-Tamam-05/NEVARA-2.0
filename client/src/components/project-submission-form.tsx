import { useForm, useWatch } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Upload, Loader2, Map, AlertCircle, Leaf, Clock3, Building, FileText, CheckCircle, ArrowRight, ArrowLeft } from 'lucide-react';
import { useState, lazy, Suspense } from 'react';
import { useMutation } from '@tanstack/react-query';
import { useToast } from '@/hooks/use-toast';
import { apiRequest } from '@/lib/queryClient';
import { z } from 'zod';

const GISLandMap = lazy(() => import('@/components/gis-land-map'));

interface ProjectSubmissionFormProps {
  onSuccess: (payload?: any) => void;
}

interface LatLng {
  lat: number;
  lng: number;
}

const contributorSubmissionSchema = z.object({
  name: z.string().min(3, 'Project name must be at least 3 characters'),
  description: z.string().min(10, 'Project description must be at least 10 characters'),
  restorationObjective: z.string().min(5, 'Restoration objective is required'),
  organizationName: z.string().optional(),
  restorationNotes: z.string().optional(),
  monitoringFrequency: z.enum(['biweekly', 'monthly', 'quarterly']).default('monthly'),
  ecosystemType: z.enum(['Mangrove', 'Seagrass', 'Salt Marsh', 'Coastal', 'Other']),
  landBoundary: z.array(z.object({ lat: z.number(), lng: z.number() })).min(3, 'Polygon boundary is required'),
});

type FormValues = z.infer<typeof contributorSubmissionSchema>;
const SUBMIT_TIMEOUT_MS = 25_000;

export function ProjectSubmissionForm({ onSuccess }: ProjectSubmissionFormProps) {
  const { toast } = useToast();
  const [step, setStep] = useState<'edit' | 'review'>('edit');
  const [fieldEvidenceFile, setFieldEvidenceFile] = useState<File | null>(null);
  const [submissionError, setSubmissionError] = useState<string | null>(null);
  const [derivedArea, setDerivedArea] = useState<number>(0);

  const form = useForm<FormValues>({
    resolver: zodResolver(contributorSubmissionSchema),
    defaultValues: {
      name: '',
      description: '',
      restorationObjective: '',
      organizationName: '',
      restorationNotes: '',
      monitoringFrequency: 'monthly',
      ecosystemType: 'Other',
      landBoundary: [],
    },
  });

  const landBoundaryRaw = useWatch({ control: form.control, name: 'landBoundary' });
  const landBoundary = (landBoundaryRaw as LatLng[]) || [];
  const monitoringFrequency = useWatch({ control: form.control, name: 'monitoringFrequency' });
  const ecosystemType = useWatch({ control: form.control, name: 'ecosystemType' });

  const handleBoundaryChange = (boundary: LatLng[], areaHectares: number) => {
    form.setValue('landBoundary', boundary, { shouldValidate: true });
    setDerivedArea(areaHectares);
  };

  const getCentroid = (coords: LatLng[]): LatLng => {
    if (!coords || coords.length === 0) return { lat: 0, lng: 0 };
    let latSum = 0;
    let lngSum = 0;
    coords.forEach(c => {
      latSum += c.lat;
      lngSum += c.lng;
    });
    return {
      lat: latSum / coords.length,
      lng: lngSum / coords.length
    };
  };

  const handleNextStep = async () => {
    setSubmissionError(null);
    const isValid = await form.trigger();
    if (!isValid) {
      toast({
        variant: 'destructive',
        title: 'Validation failed',
        description: 'Please correct errors and draw a valid GIS boundary before continuing.',
      });
      return;
    }
    setStep('review');
  };

  const submitMutation = useMutation({
    mutationFn: async (data: FormValues) => {
      const formData = new FormData();
      formData.append('name', data.name.trim());
      formData.append('description', data.description.trim());
      formData.append('restorationObjective', data.restorationObjective.trim());
      formData.append('organizationName', data.organizationName?.trim() || '');
      formData.append('restorationNotes', data.restorationNotes?.trim() || '');
      formData.append('monitoringFrequency', data.monitoringFrequency);
      formData.append('ecosystemType', data.ecosystemType);
      formData.append('landBoundary', JSON.stringify(data.landBoundary));
      
      // Send frontend-computed area as a hint; backend computes authoritative turf value.
      if (derivedArea > 0) {
        formData.append('area', String(derivedArea));
      }

      if (fieldEvidenceFile) {
        formData.append('fieldEvidence', fieldEvidenceFile);
      }

      const res = await Promise.race([
        apiRequest('POST', '/api/projects', formData),
        new Promise<Response>((_, reject) => {
          setTimeout(() => reject(new Error(`Submission timed out after ${SUBMIT_TIMEOUT_MS / 1000}s`)), SUBMIT_TIMEOUT_MS);
        }),
      ]);
      
      if (!res.ok) {
        const errBody = await res.json().catch(() => ({}));
        throw new Error(errBody.error || `Server responded with ${res.status}`);
      }
      return await res.json();
    },
    onSuccess: (data) => {
      setSubmissionError(null);
      toast({
        title: 'Project submitted',
        description: 'Project entered verifier intake. Ecological initialization has started.',
      });

      form.reset();
      setFieldEvidenceFile(null);
      setDerivedArea(0);
      setStep('edit');
      onSuccess(data);
    },
    onError: (error: Error) => {
      const message = error.message || 'Submission failed';
      setSubmissionError(message);
      toast({
        variant: 'destructive',
        title: 'Submission failed',
        description: message,
      });
    },
  });

  const onSubmit = (data: FormValues) => {
    setSubmissionError(null);
    if (!data.landBoundary || data.landBoundary.length < 3) {
      form.setError('landBoundary', {
        type: 'manual',
        message: 'Please draw a valid polygon boundary',
      });
      return;
    }
    submitMutation.mutate(data);
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0] ?? null;
    if (!file) return;
    if (file.size > 10 * 1024 * 1024) {
      toast({
        variant: 'destructive',
        title: 'File too large',
        description: 'Supporting evidence documents must be under 10MB',
      });
      return;
    }
    setFieldEvidenceFile(file);
  };

  return (
    <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-6">
      {submissionError && (
        <div className="rounded-md border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive font-medium flex items-center gap-2">
          <AlertCircle className="w-4 h-4 flex-shrink-0" />
          <span>{submissionError}</span>
        </div>
      )}

      {/* Progress Bar Wizard */}
      <div className="mb-6 flex items-center justify-between bg-muted/40 p-3 rounded-lg border">
        <div className="flex items-center gap-2">
          <div className={`w-8 h-8 rounded-full flex items-center justify-center font-bold text-sm transition-all duration-300 ${
            step === 'edit'
              ? 'bg-emerald-600 text-white ring-4 ring-emerald-500/20 shadow'
              : 'bg-emerald-100 text-emerald-800'
          }`}>
            1
          </div>
          <span className={`text-sm font-semibold transition-colors ${step === 'edit' ? 'text-emerald-700' : 'text-muted-foreground'}`}>
            Project Form
          </span>
        </div>
        <div className="flex-1 h-[2px] bg-muted/80 mx-4" />
        <div className="flex items-center gap-2">
          <div className={`w-8 h-8 rounded-full flex items-center justify-center font-bold text-sm transition-all duration-300 ${
            step === 'review'
              ? 'bg-emerald-600 text-white ring-4 ring-emerald-500/20 shadow'
              : 'bg-muted text-muted-foreground'
          }`}>
            2
          </div>
          <span className={`text-sm font-semibold transition-colors ${step === 'review' ? 'text-emerald-700' : 'text-muted-foreground'}`}>
            Review Summary
          </span>
        </div>
      </div>

      {step === 'edit' ? (
        <div className="space-y-6">
          <div className="space-y-2">
            <Label htmlFor="name" className="text-foreground font-semibold">Project Name *</Label>
            <Input
              id="name"
              {...form.register('name')}
              placeholder="Kandla Coastal Restoration Site"
              className={form.formState.errors.name ? 'border-destructive focus-visible:ring-destructive' : ''}
            />
            {form.formState.errors.name && (
              <p className="text-sm text-destructive flex items-center gap-1">
                <AlertCircle className="w-3 h-3" /> {form.formState.errors.name.message}
              </p>
            )}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label htmlFor="ecosystemType" className="flex items-center gap-2 text-foreground font-semibold">
                <Leaf className="w-4 h-4 text-emerald-500" /> Ecosystem Type *
              </Label>
              <Select
                value={ecosystemType}
                onValueChange={(value) => form.setValue('ecosystemType', value as FormValues['ecosystemType'], { shouldValidate: true })}
              >
                <SelectTrigger id="ecosystemType" className={form.formState.errors.ecosystemType ? 'border-destructive focus-visible:ring-destructive' : ''}>
                  <SelectValue placeholder="Select type" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="Mangrove">Mangrove</SelectItem>
                  <SelectItem value="Seagrass">Seagrass</SelectItem>
                  <SelectItem value="Salt Marsh">Salt Marsh</SelectItem>
                  <SelectItem value="Coastal">Coastal</SelectItem>
                  <SelectItem value="Other">Other</SelectItem>
                </SelectContent>
              </Select>
              {form.formState.errors.ecosystemType && (
                <p className="text-sm text-destructive flex items-center gap-1">
                  <AlertCircle className="w-3 h-3" /> {form.formState.errors.ecosystemType.message}
                </p>
              )}
            </div>

            <div className="space-y-2">
              <Label htmlFor="monitoringFrequency" className="flex items-center gap-2 text-foreground font-semibold">
                <Clock3 className="w-4 h-4 text-emerald-500" /> Monitoring Frequency *
              </Label>
              <Select
                value={monitoringFrequency}
                onValueChange={(value) => form.setValue('monitoringFrequency', value as FormValues['monitoringFrequency'])}
              >
                <SelectTrigger id="monitoringFrequency">
                  <SelectValue placeholder="Select frequency" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="biweekly">Biweekly</SelectItem>
                  <SelectItem value="monthly">Monthly</SelectItem>
                  <SelectItem value="quarterly">Quarterly</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className="space-y-2">
            <Label htmlFor="description" className="text-foreground font-semibold">Project Description *</Label>
            <Textarea
              id="description"
              {...form.register('description')}
              placeholder="Describe the restoration context, baseline condition, and intervention area."
              rows={4}
              className={form.formState.errors.description ? 'border-destructive focus-visible:ring-destructive' : ''}
            />
            {form.formState.errors.description && (
              <p className="text-sm text-destructive flex items-center gap-1">
                <AlertCircle className="w-3 h-3" /> {form.formState.errors.description.message}
              </p>
            )}
          </div>

          <div className="space-y-2">
            <Label htmlFor="restorationObjective" className="text-foreground font-semibold">Restoration Objective *</Label>
            <Textarea
              id="restorationObjective"
              {...form.register('restorationObjective')}
              placeholder="Example: recover tidal mangrove belt and reduce shoreline erosion."
              rows={3}
              className={form.formState.errors.restorationObjective ? 'border-destructive focus-visible:ring-destructive' : ''}
            />
            {form.formState.errors.restorationObjective && (
              <p className="text-sm text-destructive flex items-center gap-1">
                <AlertCircle className="w-3 h-3" /> {form.formState.errors.restorationObjective.message}
              </p>
            )}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label htmlFor="organizationName" className="text-foreground font-semibold">Organization Name (optional)</Label>
              <Input
                id="organizationName"
                {...form.register('organizationName')}
                placeholder="Blue Coast Foundation"
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="restorationNotes" className="text-foreground font-semibold">Restoration Notes (optional)</Label>
              <Input
                id="restorationNotes"
                {...form.register('restorationNotes')}
                placeholder="Details on planting timeline, species, etc."
              />
            </div>
          </div>

          <div className="space-y-3">
            <Label className="flex items-center gap-2 text-foreground font-semibold">
              <Map className="w-4 h-4 text-emerald-500" /> Polygon Boundary *
            </Label>
            <Suspense fallback={
              <div className="h-[400px] flex items-center justify-center border rounded-lg bg-muted/50">
                <Loader2 className="w-8 h-8 animate-spin text-muted-foreground" />
              </div>
            }>
              <GISLandMap onBoundaryChange={handleBoundaryChange} readOnly={false} initialBoundary={landBoundary} />
            </Suspense>

            {form.formState.errors.landBoundary && (
              <p className="text-sm text-destructive flex items-center gap-1">
                <AlertCircle className="w-3 h-3" /> {form.formState.errors.landBoundary.message}
              </p>
            )}

            {landBoundary && landBoundary.length > 2 && (
              <div className="rounded-md border border-emerald-500/20 bg-emerald-50/50 px-3 py-2 text-sm text-emerald-700 font-semibold flex items-center gap-2">
                <Leaf className="w-4 h-4 text-emerald-600 animate-pulse" />
                GIS boundary captured ({landBoundary.length} points). Derived area: {derivedArea.toFixed(2)} ha.
              </div>
            )}
          </div>

          <div className="space-y-2">
            <Label htmlFor="field-evidence" className="text-foreground font-semibold">Supporting Documents / Field Evidence (optional)</Label>
            <div className="group relative border-2 border-dashed rounded-lg p-4 transition-colors hover:border-emerald-500/50 bg-muted/5">
              <Input
                id="field-evidence"
                type="file"
                onChange={handleFileChange}
                accept=".pdf,.png,.jpg,.jpeg,.doc,.docx"
                className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
              />
              <div className="flex flex-col items-center justify-center gap-1 text-center">
                <Upload className="w-6 h-6 text-muted-foreground group-hover:text-emerald-600 transition-colors" />
                <p className="text-sm font-medium">
                  {fieldEvidenceFile ? fieldEvidenceFile.name : 'Click or drag to upload field evidence'}
                </p>
                <p className="text-xs text-muted-foreground">PDF, JPG, PNG, DOC, DOCX (Max 10MB)</p>
              </div>
            </div>
          </div>

          <Button
            type="button"
            onClick={handleNextStep}
            className="w-full h-12 text-base bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-700 hover:to-teal-700 transition-all font-semibold flex items-center justify-center gap-2 shadow"
          >
            Continue to Review Summary <ArrowRight className="w-4 h-4" />
          </Button>
        </div>
      ) : (
        <div className="space-y-6">
          <div className="border border-emerald-500/20 bg-emerald-500/5 rounded-lg p-4 flex items-start gap-3">
            <CheckCircle className="w-5 h-5 text-emerald-600 mt-0.5 flex-shrink-0" />
            <div>
              <h4 className="text-sm font-semibold text-emerald-800">Please Review Your Project</h4>
              <p className="text-xs text-emerald-700/80 mt-0.5">
                Ensure all parameters, geographical boundaries, and documentation are correct. Submissions undergo immediate verification initialization.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {/* Metadata Card */}
            <div className="bg-card border rounded-lg p-4 shadow-sm space-y-3">
              <div className="flex items-center gap-2 border-b pb-2">
                <FileText className="w-4 h-4 text-emerald-600" />
                <span className="font-bold text-sm text-foreground">Project Specifications</span>
              </div>
              <div className="space-y-2.5 text-sm">
                <div>
                  <span className="text-xs text-muted-foreground block font-semibold">Project Name</span>
                  <span className="font-semibold text-foreground">{form.getValues('name')}</span>
                </div>
                <div>
                  <span className="text-xs text-muted-foreground block font-semibold">Ecosystem Type</span>
                  <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-xs font-bold bg-emerald-100 text-emerald-800 border border-emerald-200">
                    <Leaf className="w-3 h-3 text-emerald-600" /> {form.getValues('ecosystemType')}
                  </span>
                </div>
                <div>
                  <span className="text-xs text-muted-foreground block font-semibold">Restoration Objective</span>
                  <p className="text-xs font-medium text-foreground/90 whitespace-pre-wrap">{form.getValues('restorationObjective')}</p>
                </div>
              </div>
            </div>

            {/* Entity/Monitoring Card */}
            <div className="bg-card border rounded-lg p-4 shadow-sm space-y-3">
              <div className="flex items-center gap-2 border-b pb-2">
                <Building className="w-4 h-4 text-emerald-600" />
                <span className="font-bold text-sm text-foreground">Entity & Monitoring</span>
              </div>
              <div className="space-y-2.5 text-sm">
                <div>
                  <span className="text-xs text-muted-foreground block font-semibold">Submitting Organization</span>
                  <span className="font-semibold text-foreground">
                    {form.getValues('organizationName')?.trim() || 'Submitted as Private Individual'}
                  </span>
                </div>
                <div>
                  <span className="text-xs text-muted-foreground block font-semibold">Monitoring Frequency</span>
                  <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-bold bg-blue-50 text-blue-700 border border-blue-100 uppercase tracking-wide">
                    <Clock3 className="w-3 h-3 text-blue-600" /> {form.getValues('monitoringFrequency')}
                  </span>
                </div>
                {form.getValues('restorationNotes') && (
                  <div>
                    <span className="text-xs text-muted-foreground block font-semibold">Additional Notes</span>
                    <p className="text-xs text-foreground/80 italic font-medium">"{form.getValues('restorationNotes')}"</p>
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Spatial / Boundary Metrics */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="bg-card border rounded-lg p-4 shadow-sm space-y-2 flex flex-col justify-center">
              <span className="text-xs font-bold text-muted-foreground uppercase tracking-wider block">Drawn Area Metric</span>
              <p className="text-3xl font-black text-emerald-600">
                {derivedArea.toFixed(2)} <span className="text-sm font-semibold text-muted-foreground">hectares</span>
              </p>
              <p className="text-xs text-muted-foreground leading-normal">
                Authoritative spatial metric computed via Turf JS projection library.
              </p>
            </div>

            <div className="bg-card border rounded-lg p-4 shadow-sm space-y-2 text-sm flex flex-col justify-center">
              <span className="text-xs font-bold text-muted-foreground uppercase tracking-wider block">Boundary Center Point</span>
              <div className="space-y-1 mt-1 font-mono text-xs">
                <div className="flex items-center justify-between border-b pb-1">
                  <span className="text-muted-foreground font-semibold">Latitude:</span>
                  <span className="font-bold text-foreground">{getCentroid(landBoundary).lat.toFixed(6)}°</span>
                </div>
                <div className="flex items-center justify-between pt-1">
                  <span className="text-muted-foreground font-semibold">Longitude:</span>
                  <span className="font-bold text-foreground">{getCentroid(landBoundary).lng.toFixed(6)}°</span>
                </div>
              </div>
            </div>
          </div>

          {/* Supporting Evidence File Preview */}
          <div className="bg-card border rounded-lg p-4 shadow-sm">
            <span className="text-xs font-bold text-muted-foreground uppercase tracking-wider block mb-2">Attached Proof & File Evidence</span>
            {fieldEvidenceFile ? (
              <div className="flex items-center gap-3 p-3 bg-muted/30 rounded border border-emerald-500/10">
                <FileText className="w-6 h-6 text-emerald-600 flex-shrink-0" />
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-semibold text-foreground truncate">{fieldEvidenceFile.name}</p>
                  <p className="text-xs text-muted-foreground">{(fieldEvidenceFile.size / (1024 * 1024)).toFixed(2)} MB</p>
                </div>
              </div>
            ) : (
              <p className="text-sm text-muted-foreground italic font-medium">No supporting document uploaded</p>
            )}
          </div>

          {/* GIS read-only Leaflet Map */}
          <div className="space-y-2">
            <h3 className="text-sm font-bold flex items-center gap-2 text-foreground">
              <Map className="w-4 h-4 text-emerald-600 animate-pulse" /> GIS Land Boundary Verification Preview
            </h3>
            <div className="border rounded-lg overflow-hidden bg-muted/20">
              <Suspense fallback={
                <div className="h-[300px] flex items-center justify-center border rounded-lg bg-muted/50">
                  <Loader2 className="w-8 h-8 animate-spin text-muted-foreground" />
                </div>
              }>
                <GISLandMap initialBoundary={landBoundary} readOnly={true} onBoundaryChange={() => {}} />
              </Suspense>
            </div>
          </div>

          {/* Back/Confirm Actions */}
          <div className="flex gap-4 pt-4 border-t">
            <Button
              type="button"
              variant="outline"
              onClick={() => setStep('edit')}
              className="flex-1 h-12 text-base font-semibold border-muted-foreground/20 hover:bg-muted/30"
              disabled={submitMutation.isPending}
            >
              <ArrowLeft className="w-4 h-4 mr-2" /> Back to Edit
            </Button>
            <Button
              type="submit"
              className="flex-grow flex-[2] h-12 text-base bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-700 hover:to-teal-700 transition-all font-semibold shadow-md text-white flex items-center justify-center gap-2"
              disabled={submitMutation.isPending}
            >
              {submitMutation.isPending ? (
                <>
                  <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                  Submitting to Intake Gateway...
                </>
              ) : (
                <>
                  Confirm & Submit Project <CheckCircle className="w-4 h-4" />
                </>
              )}
            </Button>
          </div>
        </div>
      )}
    </form>
  );
}
