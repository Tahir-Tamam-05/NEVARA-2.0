import { useState } from 'react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { HelpCircle, FileText, Shield, Map, Landmark, ChevronRight, Activity, FileCheck } from 'lucide-react';

const steps = [
  {
    icon: FileText,
    title: 'Project Submission',
    description: 'Organizations submit coastal restoration projects, detailing ecosystem type, tree species, and uploading official proof documents.',
  },
  {
    icon: Map,
    title: 'GIS Polygon Validation',
    description: 'The GIS engine processes project boundaries to calculate PostGIS-derived area and verify coordinate accuracy.',
  },
  {
    icon: Activity,
    title: 'GEE spectral Analysis',
    description: 'Google Earth Engine executes multi-index analysis (NDVI, NDWI, EVI, NBR) across historical and current satellite imagery.',
  },
  {
    icon: Shield,
    title: 'Verifier Evaluation',
    description: 'Internal verifiers review environmental anomalies, trust scores, and temporal trends in the verifier operations console.',
  },
  {
    icon: FileCheck,
    title: 'Certified Reporting',
    description: 'A certified, tamper-evident MRV score and detailed PDF analysis report are generated to formalize the ecosystem assessment.',
  },
];

interface HowItWorksModalProps {
  children?: React.ReactNode;
}

export function HowItWorksModal({ children }: HowItWorksModalProps) {
  const [currentStep, setCurrentStep] = useState(0);

  return (
    <Dialog>
      <DialogTrigger asChild>
        {children || (
          <Button variant="outline" size="sm" data-testid="button-how-it-works">
            <HelpCircle className="w-4 h-4 mr-2" />
            How it works
          </Button>
        )}
      </DialogTrigger>
      <DialogContent className="max-w-2xl max-h-[80vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="text-2xl font-heading">How Nevara MRV Works</DialogTitle>
          <DialogDescription>
            Understanding ecological intelligence and verification pipeline
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-6 mt-6">
          {steps.map((step, index) => {
            const Icon = step.icon;
            const isActive = index === currentStep;
            const isCompleted = index < currentStep;

            return (
              <div
                key={index}
                className={`p-4 rounded-lg border transition-all ${
                  isActive ? 'border-primary bg-primary/5' : 'border-border'
                }`}
              >
                <div className="flex items-start gap-4">
                  <div
                    className={`p-3 rounded-full ${
                      isActive || isCompleted ? 'bg-primary text-primary-foreground' : 'bg-muted'
                    }`}
                  >
                    <Icon className="w-5 h-5" />
                  </div>
                  <div className="flex-1">
                    <h3 className="font-semibold mb-2">
                      {index + 1}. {step.title}
                    </h3>
                    <p className="text-sm text-muted-foreground">{step.description}</p>
                  </div>
                </div>
              </div>
            );
          })}

          <div className="flex items-center justify-between pt-4 border-t">
            <Button
              variant="outline"
              onClick={() => setCurrentStep(Math.max(0, currentStep - 1))}
              disabled={currentStep === 0}
            >
              Previous
            </Button>
            <div className="flex gap-2">
              {steps.map((_, index) => (
                <button
                  key={index}
                  className={`w-2 h-2 rounded-full transition-all ${
                    index === currentStep ? 'bg-primary w-6' : 'bg-muted'
                  }`}
                  onClick={() => setCurrentStep(index)}
                />
              ))}
            </div>
            <Button
              onClick={() => setCurrentStep(Math.min(steps.length - 1, currentStep + 1))}
              disabled={currentStep === steps.length - 1}
            >
              Next
              <ChevronRight className="w-4 h-4 ml-1" />
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
