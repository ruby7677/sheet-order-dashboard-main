import React, { useCallback, useEffect, useRef, useState } from 'react';
import { RefreshCw, Upload } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { useToast } from '@/hooks/use-toast';
import { listProcessImages, uploadProcessImage, type ProcessImageSlot } from '@/services/settingsApi';
import { imageFileToWebp } from '@/utils/imageToWebp';

export const ProcessImagesSection: React.FC = () => {
  const { toast } = useToast();
  const [slots, setSlots] = useState<ProcessImageSlot[]>([]);
  const [loading, setLoading] = useState(true);
  const [uploadingSlot, setUploadingSlot] = useState<number | null>(null);
  const [previewVersion, setPreviewVersion] = useState<Record<number, string>>({});
  const fileInputs = useRef<Record<number, HTMLInputElement | null>>({});

  const loadSlots = useCallback(async () => {
    try {
      setLoading(true);
      setSlots(await listProcessImages());
    } catch (error) {
      toast({
        title: '載入失敗',
        description: error instanceof Error ? error.message : '無法載入首頁工藝照片',
        variant: 'destructive',
      });
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    void loadSlots();
  }, [loadSlots]);

  const handleFile = async (slot: number, file: File | undefined) => {
    if (!file) return;
    setUploadingSlot(slot);
    try {
      const updated = await uploadProcessImage(slot, await imageFileToWebp(file));
      const version = updated.updated_at || String(Date.now());
      setPreviewVersion((prev) => ({ ...prev, [slot]: version }));
      setSlots((prev) => prev.map((item) => (item.slot === slot ? { ...item, url: updated.url, updated_at: updated.updated_at } : item)));
      toast({ title: '照片已更新', description: '首頁工藝照片已即時替換。' });
    } catch (error) {
      toast({
        title: '照片上傳失敗',
        description: error instanceof Error ? error.message : '圖片上傳失敗',
        variant: 'destructive',
      });
    } finally {
      setUploadingSlot(null);
      const input = fileInputs.current[slot];
      if (input) input.value = '';
    }
  };

  return (
    <Card className="shadow-lg">
      <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <CardTitle className="text-lg">首頁工藝照片（傳統工藝，匠心製作）</CardTitle>
          <CardDescription>上傳後會立即替換首頁四格照片，自動轉為 WebP 格式。</CardDescription>
        </div>
        <Button variant="outline" size="sm" className="h-11 sm:h-9" onClick={() => void loadSlots()} disabled={loading}>
          <RefreshCw className={`h-4 w-4 mr-2 ${loading ? 'animate-spin' : ''}`} />
          重新載入
        </Button>
      </CardHeader>
      <CardContent>
        {loading && slots.length === 0 ? (
          <div className="py-8 text-center text-sm text-muted-foreground">載入中…</div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {slots.map((item) => {
              const version = previewVersion[item.slot] || item.updated_at || 'default';
              return (
                <div key={item.slot} className="rounded-lg border p-3 flex flex-col justify-between gap-3">
                  <div className="space-y-2">
                    <div className="aspect-[4/3] w-full overflow-hidden rounded-md bg-muted">
                      <img
                        src={`${item.url}?v=${encodeURIComponent(version)}`}
                        alt={item.title}
                        loading="lazy"
                        decoding="async"
                        className="h-full w-full object-cover"
                      />
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium text-sm">{item.slot}. {item.title}</span>
                      <Badge variant={item.updated_at ? 'default' : 'secondary'}>
                        {item.updated_at ? '已自訂' : '預設照片'}
                      </Badge>
                    </div>
                    <p className="text-xs text-muted-foreground">{item.description}</p>
                  </div>
                  <div>
                    <input
                      ref={(el) => { fileInputs.current[item.slot] = el; }}
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      className="hidden"
                      onChange={(e) => void handleFile(item.slot, e.target.files?.[0])}
                    />
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="h-11 w-full sm:h-9"
                      disabled={uploadingSlot === item.slot}
                      onClick={() => fileInputs.current[item.slot]?.click()}
                    >
                      <Upload className="h-4 w-4 mr-2" />
                      {uploadingSlot === item.slot ? '上傳中…' : '上傳替換照片'}
                    </Button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </CardContent>
    </Card>
  );
};
