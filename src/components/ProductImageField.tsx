import { useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useToast } from '@/hooks/use-toast';
import { imageFileToWebp } from '@/utils/imageToWebp';
import { uploadProductImage } from '@/services/settingsApi';

interface Props { productId: string; value: string; onChange: (url: string) => void }

export function ProductImageField({ productId, value, onChange }: Props) {
  const { toast } = useToast();
  const fileInput = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);

  const handleFile = async (file: File | undefined) => {
    if (!file) return;
    if (!productId.trim()) {
      toast({ title: '請先填寫商品 ID', variant: 'destructive' });
      if (fileInput.current) fileInput.current.value = '';
      return;
    }
    setUploading(true);
    try {
      onChange(await uploadProductImage(productId.trim(), await imageFileToWebp(file)));
      toast({ title: '照片已上傳', description: '按儲存後生效' });
    } catch (error) {
      toast({ title: '照片上傳失敗', description: error instanceof Error ? error.message : '圖片上傳失敗', variant: 'destructive' });
    } finally {
      setUploading(false);
      if (fileInput.current) fileInput.current.value = '';
    }
  };

  return (
    <div className="space-y-2">
      <Label htmlFor="image_url">圖片 URL</Label>
      <Input id="image_url" type="url" value={value} onChange={(e) => onChange(e.target.value)} placeholder="https://example.com/image.jpg" />
      <input ref={fileInput} type="file" accept="image/jpeg,image/png,image/webp" className="hidden" onChange={(e) => void handleFile(e.target.files?.[0])} />
      <Button type="button" variant="outline" size="sm" disabled={uploading} onClick={() => fileInput.current?.click()}>
        {uploading ? '上傳中…' : '上傳照片'}
      </Button>
      {value && <img src={value} alt="商品照片預覽" className="max-h-32 object-contain" />}
    </div>
  );
}
