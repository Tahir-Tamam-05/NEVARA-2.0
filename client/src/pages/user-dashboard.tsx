import { useQuery } from '@tanstack/react-query';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { FileText, Clock, Download, Plus, FileCheck, Map, Loader2, AlertTriangle, ChevronRight } from 'lucide-react';
import StatsCard from '@/components/stats-card';
import { StatusBadge } from '@/components/status-badge';
import { SubtleOceanBackground } from '@/components/ocean-background';
import { ComplianceDisclaimer } from '@/components/compliance-disclaimer';
import { useAuth } from '@/lib/auth-context';
import { format } from 'date-fns';
import { useState, lazy, Suspense, useEffect, Component } from 'react';
import type { ReactNode, ErrorInfo } from 'react';
import { ProjectSubmissionForm } from '@/components/project-submission-form';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { useToast } from '@/hooks/use-toast';
import { apiRequest, queryClient } from '@/lib/queryClient';
import type { Project } from "@shared/schema";
import { Link } from 'wouter';

class SubmitFormErrorBoundary extends Component<
  { children: ReactNode; onReset: () => void },
  { hasError: boolean; message: string }
> {
  constructor(props: { children: ReactNode; onReset: () => void }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }
  static getDerivedStateFromError(error: Error) {
    return { hasError: true, message: error?.message ?? 'Unknown error' };
  }
  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('[SubmitForm] Render error:', error, info.componentStack);
  }
  render() {
    if (this.state.hasError) {
      return (
        <div className="flex flex-col items-center justify-center py-10 text-center gap-4">
          <AlertTriangle className="w-10 h-10 text-destructive" />
          <div>
            <p className="font-semibold text-destructive mb-1">Form failed to load</p>
            <p className="text-sm text-muted-foreground max-w-xs mx-auto">{this.state.message}</p>
          </div>
          <Button variant="outline" size="sm" onClick={() => {
            this.setState({ hasError: false, message: '' });
            this.props.onReset();
          }}>
            Try again
          </Button>
        </div>
      );
    }
    return this.props.children;
  }
}

const GISLandMap = lazy(() => import('@/components/gis-land-map'));

export default function UserDashboard() {
  const { user, refreshUser } = useAuth();
  const { toast } = useToast();

  useEffect(() => {
    refreshUser();
  }, []);
  
  const [showSubmitForm, setShowSubmitForm] = useState(false);
  const [submitFormInstanceKey, setSubmitFormInstanceKey] = useState(0);
  const [selectedProject, setSelectedProject] = useState<any>(null);

  const {
    data: projects = [],
    isLoading: projectsLoading,
    error: projectsError,
    refetch: refetchProjects,
  } = useQuery<Project[]>({
    queryKey: ['/api/projects/my'],
    enabled: !!user?.id,
    refetchOnMount: 'always',
  });

  const { data: warnings = [] } = useQuery<any[]>({
    queryKey: [`/api/admin/warnings/${user?.id}`],
    enabled: !!user?.id,
  });

  // Count verifier workflow statuses
  const activeCount = projects.length;
  const verifiedCount = projects.filter((p: any) => p.status?.toLowerCase() === 'verified').length;
  const pendingCount = projects.filter((p: any) => p.status?.toLowerCase() === 'pending').length;

  // Filter projects that have available reports (completed MRV)
  const projectsWithReports = projects.filter(
    (p: any) => p.mrvStatus === 'COMPLETED' || p.status?.toLowerCase() === 'verified'
  );

  const syncContributorDashboard = async (createdProject?: Project) => {
    if (createdProject) {
      queryClient.setQueryData<Project[]>(['/api/projects/my'], (current = []) => {
        const withoutDuplicate = current.filter((project) => project.id !== createdProject.id);
        return [createdProject, ...withoutDuplicate];
      });
    }

    setShowSubmitForm(false);
    setSubmitFormInstanceKey((current) => current + 1);

    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['/api/projects/my'] }),
      queryClient.invalidateQueries({ queryKey: ['/api/projects/pending'] }),
      queryClient.invalidateQueries({ queryKey: ['/api/stats'] }),
      refetchProjects(),
    ]);
  };

  return (
    <div className="min-h-screen">
      <SubtleOceanBackground />

      <div className="container mx-auto px-6 py-8 space-y-8">
        {/* Compliance disclaimer */}
        <ComplianceDisclaimer variant="inline" />

        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-3xl font-heading font-bold">Contributor Portal</h1>
            <p className="text-muted-foreground mt-1">Submit and monitor your ecological restoration projects</p>
          </div>
          <Button onClick={() => setShowSubmitForm(true)} data-testid="button-submit-project">
            <Plus className="w-4 h-4 mr-2" />
            Submit Project
          </Button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
          <StatsCard
            title="Total Projects"
            value={activeCount}
            icon={FileText}
            gradient
          />
          <StatsCard
            title="Verified Projects"
            value={verifiedCount}
            icon={FileCheck}
          />
          <StatsCard
            title="Pending Review"
            value={pendingCount}
            icon={Clock}
          />
          <StatsCard
            title="Admin Warnings"
            value={warnings.length}
            icon={AlertTriangle}
            className={warnings.length > 0 ? 'border-amber-500 bg-amber-50/5' : ''}
          />
        </div>

        {warnings.length > 0 && (
          <Card className="border-amber-600/20 bg-amber-50/50">
            <CardHeader className="pb-3 border-b border-amber-600/10">
              <CardTitle className="flex items-center gap-2 text-amber-700">
                <AlertTriangle className="w-5 h-5" />
                Administrative Warnings
              </CardTitle>
              <CardDescription className="text-amber-600/80">
                Please review the follow-up actions required by the administration.
              </CardDescription>
            </CardHeader>
            <CardContent className="pt-4 space-y-3">
              {warnings.map((w: any, i: number) => (
                <div key={i} className="flex items-start gap-3 p-3 rounded-lg bg-background/50 border border-amber-200">
                  <div className={`mt-1 w-2 h-2 rounded-full ${w.severity === 'Critical' ? 'bg-red-500' :
                    w.severity === 'Medium' ? 'bg-amber-500' : 'bg-blue-500'
                    }`} />
                  <div>
                    <p className="text-sm font-semibold">{w.message}</p>
                    <p className="text-[10px] uppercase font-bold tracking-widest text-muted-foreground mt-1">
                      {format(new Date(w.date), 'PPPP')} • Severity: {w.severity}
                    </p>
                  </div>
                </div>
              ))}
            </CardContent>
          </Card>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
          {/* My Projects */}
          <div className="lg:col-span-2 space-y-8">
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <FileText className="w-5 h-5" />
                  My Projects
                </CardTitle>
                <CardDescription font-sans>All submitted ecological restoration projects</CardDescription>
              </CardHeader>
              <CardContent>
                {projectsLoading ? (
                  <div className="text-center py-8 text-muted-foreground">Loading projects...</div>
                ) : projectsError ? (
                  <div className="text-center py-12">
                    <p className="text-destructive font-medium mb-2">Could not load projects</p>
                    <p className="text-sm text-muted-foreground mb-4">Check your connection and try again.</p>
                    <Button variant="outline" size="sm" onClick={() => refetchProjects()}>Retry</Button>
                  </div>
                ) : projects.length === 0 ? (
                  <div className="text-center py-12">
                    <FileText className="w-12 h-12 mx-auto text-muted-foreground/50 mb-4" />
                    <p className="text-muted-foreground mb-4">No projects yet</p>
                    <Button onClick={() => setShowSubmitForm(true)}>
                      <Plus className="w-4 h-4 mr-2" />
                      Submit Your First Project
                    </Button>
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full">
                      <thead>
                        <tr className="border-b text-left text-sm text-muted-foreground">
                          <th className="pb-3 font-medium">Project Name</th>
                          <th className="pb-3 font-medium">Status</th>
                          <th className="pb-3 font-medium">Ecosystem</th>
                          <th className="pb-3 font-medium">Monitored Area (ha)</th>
                          <th className="pb-3 font-medium">Submitted</th>
                          <th className="pb-3 font-medium">Actions</th>
                        </tr>
                      </thead>
                      <tbody>
                        {projects.map((project: any) => (
                          <tr key={project.id} className="border-b hover-elevate" data-testid={`row-project-${project.id}`}>
                            <td className="py-4 font-medium">{project.name}</td>
                            <td className="py-4">
                              <StatusBadge status={project.status} />
                            </td>
                            <td className="py-4 text-sm font-medium">
                              {project.ecosystemType}
                            </td>
                            <td className="py-4">
                              <div className="text-sm">
                                <div className="font-semibold text-primary">{project.area?.toFixed(2) || '0.00'} ha</div>
                              </div>
                            </td>
                            <td className="py-4 text-sm text-muted-foreground">
                              {format(new Date(project.submittedAt), 'PP')}
                            </td>
                            <td className="py-4">
                              <Button
                                variant="outline"
                                size="sm"
                                onClick={() => setSelectedProject(project)}
                                data-testid={`button-view-${project.id}`}
                              >
                                View Details
                              </Button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </CardContent>
            </Card>
          </div>

          {/* Uploaded Reports Section */}
          <div className="lg:col-span-1">
            <Card className="h-full">
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <FileCheck className="w-5 h-5 text-emerald-500" />
                  Monitoring Reports
                </CardTitle>
                <CardDescription>Generated MRV and ecological health audits</CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                {projectsLoading ? (
                  <div className="text-center py-4 text-muted-foreground">Loading reports...</div>
                ) : projectsWithReports.length === 0 ? (
                  <div className="text-center py-8 text-muted-foreground flex flex-col items-center justify-center">
                    <FileCheck className="w-10 h-10 text-muted-foreground/30 mb-2" />
                    <p className="text-xs">No reports generated yet.</p>
                    <p className="text-[10px] mt-1 text-center">Reports are uploaded as soon as the verifier validates the GIS boundary and starts the MRV process.</p>
                  </div>
                ) : (
                  projectsWithReports.map((project: any) => (
                    <Card key={project.id} className="border border-emerald-500/20 bg-emerald-50/5 dark:bg-emerald-950/5 overflow-hidden hover:border-emerald-500/40 transition-colors">
                      <div className="p-4 flex flex-col justify-between h-full space-y-3">
                        <div>
                          <h4 className="font-semibold text-sm line-clamp-1">{project.name}</h4>
                          <span className="text-[10px] text-muted-foreground capitalize">{project.ecosystemType} &bull; {project.area?.toFixed(1)} ha</span>
                        </div>
                        <div className="flex items-center justify-between">
                          <span className="text-[10px] font-bold text-emerald-600 dark:text-emerald-400 bg-emerald-100/50 dark:bg-emerald-950/50 px-2 py-0.5 rounded">
                            MRV COMPLETED
                          </span>
                          <Link href={`/projects/${project.id}/mrv-report`}>
                            <Button size="sm" className="gap-1 bg-emerald-600 hover:bg-emerald-700 text-white font-medium text-xs">
                              View Report
                              <ChevronRight className="w-3.5 h-3.5" />
                            </Button>
                          </Link>
                        </div>
                      </div>
                    </Card>
                  ))
                )}
              </CardContent>
            </Card>
          </div>
        </div>
      </div>

      <Dialog
        open={showSubmitForm}
        onOpenChange={(open) => {
          setShowSubmitForm(open);
          if (!open) {
            setSubmitFormInstanceKey((current) => current + 1);
          }
        }}
      >
        <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="text-2xl font-heading">Submit New Project</DialogTitle>
          </DialogHeader>
          <SubmitFormErrorBoundary onReset={() => setSubmitFormInstanceKey((k) => k + 1)}>
            {showSubmitForm ? (
              <ProjectSubmissionForm
                key={submitFormInstanceKey}
                onSuccess={(payload) => {
                  void syncContributorDashboard(payload?.project);
                }}
              />
            ) : null}
          </SubmitFormErrorBoundary>
        </DialogContent>
      </Dialog>

      <Dialog open={!!selectedProject} onOpenChange={() => setSelectedProject(null)}>
        <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
          {selectedProject && (
            <>
              <DialogHeader>
                <DialogTitle className="text-2xl font-heading">{selectedProject.name}</DialogTitle>
              </DialogHeader>
              <div className="space-y-6">
                <div>
                  <h3 className="font-semibold mb-2">Description</h3>
                  <p className="text-muted-foreground">{selectedProject.description}</p>
                </div>
                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <h3 className="font-semibold mb-1">Status</h3>
                    <StatusBadge status={selectedProject.status} />
                  </div>
                  <div>
                    <h3 className="font-semibold mb-1">Monitoring Status</h3>
                    <span className="text-sm font-semibold text-primary capitalize">{selectedProject.mrvStatus || 'NONE'}</span>
                  </div>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 border-t pt-4">
                  <div>
                    <h3 className="font-semibold mb-2">Location</h3>
                    <p className="text-muted-foreground">{selectedProject.location || 'N/A'}</p>
                  </div>
                  <div>
                    <h3 className="font-semibold mb-2">Submitted Area</h3>
                    <p className="text-muted-foreground">{selectedProject.area || 'N/A'} hectares</p>
                  </div>
                  <div>
                    <h3 className="font-semibold mb-2">Ecosystem Type</h3>
                    <p className="text-muted-foreground">{selectedProject.ecosystemType || 'N/A'}</p>
                  </div>
                  <div>
                    <h3 className="font-semibold mb-2">Monitoring Frequency</h3>
                    <p className="text-muted-foreground">{selectedProject.monitoringFrequency || 'monthly'}</p>
                  </div>
                  {selectedProject.areaHectares != null && (
                    <div>
                      <h3 className="font-semibold mb-2">Verified GIS Area</h3>
                      <p className="text-muted-foreground">{selectedProject.areaHectares.toFixed(4)} ha</p>
                    </div>
                  )}
                  {selectedProject.perimeterKm != null && (
                    <div>
                      <h3 className="font-semibold mb-2">GIS Perimeter</h3>
                      <p className="text-muted-foreground">{selectedProject.perimeterKm.toFixed(3)} km</p>
                    </div>
                  )}
                </div>

                {selectedProject.landBoundary && (
                  <div className="border-t pt-4">
                    <h3 className="font-semibold mb-2 flex items-center gap-2">
                      <Map className="w-4 h-4" />
                      Land Boundary Map
                    </h3>
                    <Suspense fallback={
                      <div className="h-[300px] flex items-center justify-center border rounded-lg bg-muted/50">
                        <Loader2 className="w-8 h-8 animate-spin text-muted-foreground" />
                      </div>
                    }>
                      <GISLandMap
                        initialBoundary={(() => {
                          try {
                            return JSON.parse(selectedProject.landBoundary);
                          } catch {
                            return [];
                          }
                        })()}
                        onBoundaryChange={() => { }}
                        readOnly={true}
                      />
                    </Suspense>
                  </div>
                )}
                {selectedProject.rejectionReason && (
                  <div className="border-t pt-4">
                    <h3 className="font-semibold mb-2">Rejection Reason</h3>
                    <p className="text-destructive font-medium">{selectedProject.rejectionReason}</p>
                  </div>
                )}
                {selectedProject.proofFileUrl && (
                  <div className="border-t pt-4">
                    <h3 className="font-semibold mb-2">Proof Document</h3>
                    <Button variant="outline" size="sm" asChild>
                      <a href={selectedProject.proofFileUrl} target="_blank" rel="noopener noreferrer">
                        <FileText className="w-4 h-4 mr-2" />
                        View Proof
                      </a>
                    </Button>
                  </div>
                )}
                {(selectedProject.mrvStatus === 'COMPLETED' || selectedProject.status?.toLowerCase() === 'verified') && (
                  <div className="border-t pt-4 flex justify-end">
                    <Link href={`/projects/${selectedProject.id}/mrv-report`}>
                      <Button className="gap-2 bg-emerald-600 hover:bg-emerald-700 text-white font-medium">
                        <FileCheck className="w-4 h-4" />
                        View Full MRV Report
                      </Button>
                    </Link>
                  </div>
                )}
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
