import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Download, FileText, ExternalLink, Loader2 } from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import { intelligenceApi, type ReportRecord } from '@/lib/intelligence-api';
import { useState } from 'react';
import { useToast } from '@/hooks/use-toast';

function useAuthDownload() {
  const [downloading, setDownloading] = useState<string | null>(null);
  const { toast } = useToast();

  const download = async (projectId: string, reportId: string, filename: string) => {
    setDownloading(reportId);
    try {
      const token = localStorage.getItem('bluecarbon_token');
      const res = await fetch(`/api/projects/${projectId}/reports/${reportId}/download`, {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      if (!res.ok) throw new Error(`Server returned ${res.status}`);
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    } catch (err) {
      toast({ variant: 'destructive', title: 'Download failed', description: err instanceof Error ? err.message : 'Could not download report.' });
    } finally {
      setDownloading(null);
    }
  };

  return { download, downloading };
}

export function ReportPreviewPanel({ projectId }: { projectId: string }) {
  const { data: reports = [], isLoading } = useQuery({
    queryKey: ['intelligence-reports', projectId],
    queryFn: () => intelligenceApi.getReports(projectId),
  });
  const { download, downloading } = useAuthDownload();

  const latest = reports[0] as ReportRecord | undefined;

  return (
    <Card>
      <CardHeader>
        <CardTitle>Report Preview & Export</CardTitle>
        <CardDescription>Manage report versions and export artifacts</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {isLoading ? (
          <div className="text-sm text-muted-foreground">Loading reports...</div>
        ) : reports.length === 0 ? (
          <div className="rounded-lg border border-dashed p-4 text-sm text-muted-foreground">
            No generated reports yet.
          </div>
        ) : (
          <>
            <div className="rounded-lg border p-3 bg-muted/10">
              <p className="font-semibold text-sm">Latest: {latest?.title}</p>
              <p className="text-xs text-muted-foreground">v{latest?.version} • {latest?.reportType} • {new Date(latest?.generatedAt ?? Date.now()).toLocaleString()}</p>
            </div>
            <div className="space-y-2 max-h-52 overflow-auto pr-1">
              {reports.map((r: ReportRecord) => (
                <div key={r.id} className="flex items-center justify-between rounded-lg border p-2">
                  <div className="min-w-0">
                    <p className="text-sm font-medium truncate">{r.title}</p>
                    <p className="text-xs text-muted-foreground">v{r.version} • {new Date(r.generatedAt).toLocaleDateString()}</p>
                  </div>
                  <div className="flex items-center gap-1">
                    {/* View in browser — no-auth HTML endpoint */}
                    <Button size="sm" variant="ghost" asChild title="View in browser">
                      <a href={`/api/projects/${projectId}/reports/${r.id}/view`} target="_blank" rel="noreferrer">
                        <ExternalLink className="w-4 h-4" />
                      </a>
                    </Button>
                    {/* Download — uses auth token via JS fetch → blob URL */}
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => download(projectId, r.id, `report-${r.id}.html`)}
                      disabled={downloading === r.id}
                      title="Download"
                    >
                      {downloading === r.id
                        ? <Loader2 className="w-4 h-4 animate-spin" />
                        : <Download className="w-4 h-4" />}
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          </>
        )}

        {latest && (
          <Button asChild size="sm">
            <a href={`/api/projects/${projectId}/reports/latest-view`} target="_blank" rel="noreferrer">
              <FileText className="w-4 h-4 mr-1" /> Open Latest Report
            </a>
          </Button>
        )}
      </CardContent>
    </Card>
  );
}
