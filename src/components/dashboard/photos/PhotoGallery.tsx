import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { format } from "date-fns";
import { ChevronLeft, ChevronRight, X, Upload, Images, Check, Download, Trash2, Star, CheckSquare, ExternalLink } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useCurrentProperty } from "@/hooks/useCurrentProperty";
import { useAccessRole } from "@/hooks/useAccessRole";
import { getSignedUrl } from "@/lib/storageUrls";
import { parseDateOnly } from "@/lib/dateOnly";
import { PHOTO_COLUMNS, PHOTO_OR_FILTER, PhotoDoc, PhotoFilter, matchesFilter, photoBucket, photoDate, deleteDocumentWithFile } from "@/lib/photos";
import { CATEGORY_LABELS } from "@/components/dashboard/documents/constants";
import DocumentUploadDialog from "@/components/dashboard/documents/DocumentUploadDialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { useToast } from "@/hooks/use-toast";
import { cn } from "@/lib/utils";

const FILTERS: { id: PhotoFilter; label: string }[] = [
  { id: "all", label: "All" },
  { id: "listing", label: "Listing" },
  { id: "property", label: "Property" },
  { id: "maintenance", label: "Maintenance" },
  { id: "inventory", label: "Inventory" },
  { id: "contractor", label: "Contractor" },
];

const IMAGE_ACCEPT = "image/*,image/heic,image/heif,.heic,.heif";

function toDate(v: string): Date {
  return v.length === 10 ? parseDateOnly(v) ?? new Date(v) : new Date(v);
}

const PhotoThumb = ({ doc, className, loading = "lazy" }: { doc: PhotoDoc; className?: string; loading?: "lazy" | "eager" }) => {
  const { data: url } = useQuery({
    queryKey: ["photo_url", doc.id, doc.file_path],
    queryFn: () => getSignedUrl(photoBucket(doc), doc.file_path),
    staleTime: 30 * 60_000,
  });
  if (!url) return <div className={cn("bg-muted animate-pulse", className)} />;
  return <img src={url} alt={doc.title || doc.name} loading={loading} className={className} />;
};

const PhotoGallery = () => {
  const { activePropertyId, activeProperty } = useCurrentProperty();
  const { canEdit } = useAccessRole(activePropertyId);
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const slug = (activeProperty as any)?.slug;

  const [filter, setFilter] = useState<PhotoFilter>("all");
  const [openIndex, setOpenIndex] = useState<number | null>(null);
  const [selectMode, setSelectMode] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [uploadOpen, setUploadOpen] = useState(false);
  const [confirmIds, setConfirmIds] = useState<string[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [editTitle, setEditTitle] = useState("");
  const [editDesc, setEditDesc] = useState("");

  const { data: photos = [], isLoading } = useQuery({
    queryKey: ["property_photos", activePropertyId],
    enabled: !!activePropertyId,
    queryFn: async () => {
      const { data, error } = await supabase.from("documents").select(PHOTO_COLUMNS)
        .eq("property_id", activePropertyId!)
        .or(PHOTO_OR_FILTER)
        .order("document_date", { ascending: false, nullsFirst: false })
        .order("uploaded_at", { ascending: false, nullsFirst: false });
      if (error) throw error;
      return (data || []) as unknown as PhotoDoc[];
    },
  });

  const { data: coverId } = useQuery({
    queryKey: ["property_cover_id", activePropertyId],
    enabled: !!activePropertyId,
    queryFn: async () => {
      const { data } = await supabase.from("properties").select("cover_photo_document_id").eq("id", activePropertyId!).maybeSingle();
      return (data as any)?.cover_photo_document_id as string | null;
    },
  });

  const counts = useMemo(() => Object.fromEntries(FILTERS.map((f) => [f.id, photos.filter((p) => matchesFilter(p, f.id)).length])), [photos]);
  const visible = useMemo(() => photos.filter((p) => matchesFilter(p, filter)), [photos, filter]);
  const groups = useMemo(() => {
    const out: { key: string; label: string; items: { doc: PhotoDoc; index: number }[] }[] = [];
    visible.forEach((doc, index) => {
      const d = toDate(photoDate(doc));
      const key = format(d, "yyyy-MM");
      let g = out.find((x) => x.key === key);
      if (!g) { g = { key, label: format(d, "MMMM yyyy"), items: [] }; out.push(g); }
      g.items.push({ doc, index });
    });
    return out;
  }, [visible]);

  const current = openIndex != null ? visible[openIndex] : null;

  useEffect(() => {
    if (current) { setEditTitle(current.title || current.name || ""); setEditDesc(current.description || ""); }
  }, [current?.id]);

  useEffect(() => {
    if (openIndex == null) return;
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (e.key === "Escape") { setOpenIndex(null); return; }
      if (tag === "INPUT" || tag === "TEXTAREA") return;
      if (e.key === "ArrowRight") setOpenIndex((i) => (i == null ? i : Math.min(visible.length - 1, i + 1)));
      if (e.key === "ArrowLeft") setOpenIndex((i) => (i == null ? i : Math.max(0, i - 1)));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [openIndex, visible.length]);

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ["property_photos", activePropertyId] });
    queryClient.invalidateQueries({ queryKey: ["documents_hub"] });
    queryClient.invalidateQueries({ queryKey: ["documents_important"] });
    queryClient.invalidateQueries({ queryKey: ["property_covers"] });
  };

  const saveEdit = async () => {
    if (!current) return;
    const { error } = await supabase.from("documents").update({ title: editTitle.trim() || null, description: editDesc.trim() || null }).eq("id", current.id);
    if (error) return toast({ title: "Could not save", description: error.message, variant: "destructive" });
    toast({ title: "Saved" });
    refresh();
  };

  const setCover = async () => {
    if (!current) return;
    const { error } = await supabase.rpc("set_property_cover_photo" as any, { p_property_id: activePropertyId, p_document_id: current.id });
    if (error) return toast({ title: "Could not set cover", description: error.message, variant: "destructive" });
    toast({ title: "Cover photo set" });
    queryClient.invalidateQueries({ queryKey: ["property_cover_id", activePropertyId] });
    queryClient.invalidateQueries({ queryKey: ["property_covers"] });
  };

  const doDelete = async () => {
    if (!confirmIds) return;
    setBusy(true);
    try {
      for (const id of confirmIds) {
        const doc = photos.find((p) => p.id === id);
        if (doc) await deleteDocumentWithFile(doc);
      }
      toast({ title: `${confirmIds.length} photo${confirmIds.length > 1 ? "s" : ""} deleted` });
      setSelected(new Set());
      setOpenIndex(null);
      refresh();
    } catch (e: any) {
      toast({ title: "Delete failed", description: e.message, variant: "destructive" });
    } finally {
      setBusy(false);
      setConfirmIds(null);
    }
  };

  const downloadSelected = async () => {
    setBusy(true);
    try {
      const JSZip = (await import("jszip")).default;
      const zip = new JSZip();
      const used = new Map<string, number>();
      for (const id of selected) {
        const doc = photos.find((p) => p.id === id);
        if (!doc) continue;
        const { data } = await supabase.storage.from(photoBucket(doc)).download(doc.file_path);
        if (!data) continue;
        let name = doc.file_name || doc.file_path.split("/").pop() || "photo";
        const n = used.get(name) || 0;
        used.set(name, n + 1);
        if (n) name = name.replace(/(\.[^.]+)?$/, (ext) => ` (${n})${ext}`);
        zip.file(name, data);
      }
      const blob = await zip.generateAsync({ type: "blob" });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = `${slug || "photos"}-photos.zip`;
      a.click();
      URL.revokeObjectURL(a.href);
    } finally {
      setBusy(false);
    }
  };

  const toggle = (id: string) => setSelected((s) => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });

  const uploadButton = canEdit && (
    <Button onClick={() => setUploadOpen(true)} className="font-body"><Upload className="mr-2 h-4 w-4" /> Upload photos</Button>
  );

  return (
    <div>
      <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="font-display text-2xl font-bold">Photos</h2>
          <p className="font-body text-sm text-muted-foreground">Every photo for this home in one place</p>
        </div>
        {photos.length > 0 && (
          <div className="flex flex-wrap gap-2">
            {selectMode ? (
              <>
                <span className="self-center font-body text-sm text-muted-foreground">{selected.size} selected</span>
                <Button variant="outline" disabled={!selected.size || busy} onClick={downloadSelected} className="font-body"><Download className="mr-2 h-4 w-4" /> Download</Button>
                {canEdit && <Button variant="outline" disabled={!selected.size || busy} onClick={() => setConfirmIds([...selected])} className="font-body text-destructive"><Trash2 className="mr-2 h-4 w-4" /> Delete</Button>}
                <Button variant="ghost" onClick={() => { setSelectMode(false); setSelected(new Set()); }} className="font-body">Done</Button>
              </>
            ) : (
              <>
                <Button variant="outline" onClick={() => setSelectMode(true)} className="font-body"><CheckSquare className="mr-2 h-4 w-4" /> Select</Button>
                {uploadButton}
              </>
            )}
          </div>
        )}
      </div>

      {isLoading ? (
        <div className="grid grid-cols-2 gap-2 md:grid-cols-4">{Array.from({ length: 8 }).map((_, i) => <div key={i} className="aspect-square rounded-md bg-muted animate-pulse" />)}</div>
      ) : photos.length === 0 ? (
        <div className="rounded-lg border border-dashed border-border p-10 text-center">
          <Images className="mx-auto mb-3 h-10 w-10 text-muted-foreground" />
          <p className="font-display text-lg font-semibold">No photos yet</p>
          <p className="mx-auto mb-4 mt-1 max-w-md font-body text-sm text-muted-foreground">Photos you add to maintenance entries and inventory items will show up here automatically.</p>
          {uploadButton}
        </div>
      ) : (
        <>
          <div className="mb-5 flex flex-wrap gap-2">
            {FILTERS.map((f) => (
              <button
                key={f.id}
                onClick={() => setFilter(f.id)}
                className={cn("rounded-full border px-3 py-1 font-body text-sm transition-colors",
                  filter === f.id ? "border-primary bg-primary text-primary-foreground" : "border-border bg-card hover:border-accent")}
              >
                {f.label} <span className="opacity-70">{counts[f.id]}</span>
              </button>
            ))}
          </div>
          {visible.length === 0 && <p className="font-body text-sm text-muted-foreground">No photos in this group.</p>}
          {groups.map((g) => (
            <section key={g.key} className="mb-6">
              <h3 className="mb-2 font-display text-base font-semibold">{g.label}</h3>
              <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
                {g.items.map(({ doc, index }) => {
                  const isSel = selected.has(doc.id);
                  return (
                    <button
                      key={doc.id}
                      aria-label={doc.title || doc.name}
                      onClick={() => (selectMode ? toggle(doc.id) : setOpenIndex(index))}
                      className={cn("group relative aspect-square overflow-hidden rounded-md bg-muted", isSel && "ring-2 ring-accent ring-offset-2")}
                    >
                      <PhotoThumb doc={doc} className="h-full w-full object-cover transition-transform group-hover:scale-105" />
                      {coverId === doc.id && <span className="absolute left-1.5 top-1.5 rounded bg-background/90 px-1.5 py-0.5 font-body text-[10px] font-semibold uppercase">Cover</span>}
                      {selectMode && (
                        <span className={cn("absolute right-1.5 top-1.5 flex h-6 w-6 items-center justify-center rounded-full border-2 border-white", isSel ? "bg-accent" : "bg-black/30")}>
                          {isSel && <Check className="h-4 w-4 text-white" />}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </section>
          ))}
        </>
      )}

      <Dialog open={!!current} onOpenChange={(o) => !o && setOpenIndex(null)}>
        <DialogContent className="flex h-[95vh] max-w-[95vw] flex-col gap-0 overflow-hidden border-0 bg-black p-0 text-white sm:rounded-lg [&>button]:hidden">
          {current && (
            <>
              <DialogTitle className="sr-only">{current.title || current.name}</DialogTitle>
              <div className="relative flex min-h-0 flex-1 items-center justify-center">
                <PhotoThumb key={current.id} doc={current} loading="eager" className="max-h-full max-w-full object-contain" />
                <button aria-label="Close" onClick={() => setOpenIndex(null)} className="absolute right-3 top-3 rounded-full bg-white/10 p-2 hover:bg-white/20"><X className="h-5 w-5" /></button>
                {openIndex! > 0 && (
                  <button aria-label="Previous photo" onClick={() => setOpenIndex(openIndex! - 1)} className="absolute left-3 rounded-full bg-white/10 p-2 hover:bg-white/20"><ChevronLeft className="h-6 w-6" /></button>
                )}
                {openIndex! < visible.length - 1 && (
                  <button aria-label="Next photo" onClick={() => setOpenIndex(openIndex! + 1)} className="absolute right-3 rounded-full bg-white/10 p-2 hover:bg-white/20"><ChevronRight className="h-6 w-6" /></button>
                )}
              </div>
              <div className="space-y-3 border-t border-white/10 bg-black/90 p-4 font-body text-sm">
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                  <span className="font-semibold">{current.title || current.name}</span>
                  <span className="text-white/60">{format(toDate(photoDate(current)), "MMM d, yyyy")}</span>
                  <span className="text-white/60">{CATEGORY_LABELS[current.category] || current.category}</span>
                  <span className="text-white/40">{openIndex! + 1} / {visible.length}</span>
                  <span className="ml-auto flex flex-wrap gap-3">
                    <Link to={`/p/${slug}/documents?doc=${current.id}`} className="inline-flex items-center gap-1 text-accent hover:underline"><ExternalLink className="h-3.5 w-3.5" /> Open in Documents</Link>
                    {current.maintenance_log_id && <Link to={`/p/${slug}/activity/log`} className="text-accent hover:underline">View maintenance entry</Link>}
                    {current.home_item_id && <Link to={`/p/${slug}/home/inventory`} className="text-accent hover:underline">View inventory item</Link>}
                  </span>
                </div>
                {current.description && !canEdit && <p className="text-white/80">{current.description}</p>}
                {canEdit && (
                  <div className="flex flex-col gap-2 md:flex-row md:items-start">
                    <Input value={editTitle} onChange={(e) => setEditTitle(e.target.value)} placeholder="Title" aria-label="Title" className="border-white/20 bg-white/5 text-white md:w-64" />
                    <Textarea value={editDesc} onChange={(e) => setEditDesc(e.target.value)} placeholder="Caption" aria-label="Caption" rows={1} className="min-h-10 flex-1 border-white/20 bg-white/5 text-white" />
                    <div className="flex gap-2">
                      <Button size="sm" variant="secondary" onClick={saveEdit}>Save</Button>
                      <Button size="sm" variant="secondary" onClick={setCover} disabled={coverId === current.id}><Star className="mr-1 h-4 w-4" />{coverId === current.id ? "Cover photo" : "Set as cover photo"}</Button>
                      <Button size="sm" variant="destructive" onClick={() => setConfirmIds([current.id])}><Trash2 className="mr-1 h-4 w-4" />Delete</Button>
                    </div>
                  </div>
                )}
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>

      <AlertDialog open={!!confirmIds} onOpenChange={(o) => !o && setConfirmIds(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete {confirmIds?.length === 1 ? "this photo" : `${confirmIds?.length} photos`}?</AlertDialogTitle>
            <AlertDialogDescription>The file is removed from this home's Documents too. This can't be undone.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy}>Cancel</AlertDialogCancel>
            <AlertDialogAction disabled={busy} onClick={(e) => { e.preventDefault(); doDelete(); }} className="bg-destructive text-destructive-foreground hover:bg-destructive/90">
              {busy ? "Deleting..." : "Delete"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {uploadOpen && activeProperty && (
        <DocumentUploadDialog
          open={uploadOpen}
          onOpenChange={setUploadOpen}
          properties={[{ id: activeProperty.id, name: activeProperty.name }]}
          onComplete={refresh}
          defaultCategory="property_photo"
          accept={IMAGE_ACCEPT}
          maxFiles={50}
        />
      )}
    </div>
  );
};

export default PhotoGallery;
