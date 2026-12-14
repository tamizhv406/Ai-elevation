import { formatBytes } from "@aes/shared";
import * as DocumentPicker from "expo-document-picker";
import * as ImagePicker from "expo-image-picker";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useState } from "react";
import { Alert, ScrollView, Text, View } from "react-native";
import { ImportedModelViewer } from "@/components/imported-model-viewer";
import { Button, Card, Chip, Field, H, Muted, Notice, ProgressBar, s } from "@/components/ui";
import { errorMessage } from "@/lib/api";
import { uploadInput, type LocalFile } from "@/lib/media";
import { colors } from "@/lib/theme";

type Kind = "floor_plan" | "photo" | "model3d";
const KINDS: { kind: Kind; label: string; exts: string[]; maxMb: number; views: [string, string][] }[] = [
  { kind: "photo", label: "Photo", exts: ["jpg", "jpeg", "png"], maxMb: 20, views: [["front", "Front"], ["left", "Left"], ["right", "Right"], ["rear", "Rear"], ["other", "Other"]] },
  { kind: "floor_plan", label: "Floor plan", exts: ["pdf", "jpg", "jpeg", "png"], maxMb: 50, views: [["ground_floor", "Ground"], ["first_floor", "First"], ["second_floor", "Second"], ["third_floor", "Third"], ["roof", "Roof"], ["site", "Site"], ["other", "Other"]] },
  { kind: "model3d", label: "3D model", exts: ["glb", "gltf", "obj", "stl"], maxMb: 50, views: [["full_model", "Full building"], ["other", "Other"]] },
];
const defaultPhotoName = () => `photo_${Date.now()}.jpg`;
const MIME: Record<string, string> = { jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", pdf: "application/pdf", glb: "model/gltf-binary", gltf: "model/gltf+json", obj: "model/obj", stl: "model/stl" };

export default function Upload() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const [kind, setKind] = useState<Kind>("photo");
  const spec = KINDS.find((k) => k.kind === kind)!;
  const [view, setView] = useState(spec.views[0][0]);
  const [file, setFile] = useState<LocalFile | null>(null);
  const [pageNumber, setPageNumber] = useState(1);
  const [pageText, setPageText] = useState("1");
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  const fileExt = file?.name.split(".").pop()?.toLowerCase() ?? "";
  const isPdfPlan = kind === "floor_plan" && fileExt === "pdf";

  function accept(f: LocalFile) {
    const ext = f.name.split(".").pop()?.toLowerCase() ?? "";
    if (!spec.exts.includes(ext)) return setError(`Unsupported file type for ${spec.label.toLowerCase()}. Allowed: ${spec.exts.join(", ")}`);
    if (f.size && f.size > spec.maxMb * 1024 * 1024) return setError(`File is larger than ${spec.maxMb} MB`);
    setError(null);
    setPageNumber(1);
    setPageText("1");
    setFile({ ...f, type: MIME[ext] ?? f.type });
  }

  function updatePage(next: number) {
    const clamped = Math.max(1, Math.min(200, Math.floor(next)));
    setPageNumber(clamped);
    setPageText(String(clamped));
  }

  async function fromCamera(camera: boolean) {
    const perm = camera ? await ImagePicker.requestCameraPermissionsAsync() : await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted) return setError(camera ? "Camera permission is needed to take a photo." : "Photo library permission is needed.");
    const r = camera ? await ImagePicker.launchCameraAsync({ mediaTypes: ["images"], quality: 0.9 }) : await ImagePicker.launchImageLibraryAsync({ mediaTypes: ["images"], quality: 0.9 });
    if (r.canceled) return;
    const a = r.assets[0];
    const name = a.fileName ?? defaultPhotoName();
    accept({ uri: a.uri, name: /\.(jpe?g|png)$/i.test(name) ? name : `${name}.jpg`, type: a.mimeType ?? "image/jpeg", size: a.fileSize });
  }

  async function fromFiles() {
    const r = await DocumentPicker.getDocumentAsync({ copyToCacheDirectory: true, type: kind === "model3d" ? "*/*" : kind === "floor_plan" ? ["application/pdf", "image/jpeg", "image/png"] : ["image/jpeg", "image/png"] });
    if (r.canceled) return;
    const a = r.assets[0];
    accept({ uri: a.uri, name: a.name, type: a.mimeType ?? "application/octet-stream", size: a.size });
  }

  async function upload() {
    if (!file) return;
    setProgress(0);
    setError(null);
    try {
      const uploaded = await uploadInput(id, file, kind, view, setProgress, "bottom", isPdfPlan ? pageNumber : 1);
      const totalPages = uploaded.floor_plan?.total_pages ?? 1;
      const msg = totalPages > 1
        ? `Page ${pageNumber} of ${totalPages} was uploaded and queued for analysis.`
        : "The file is being analysed. Results appear on the project screen.";
      Alert.alert("Uploaded", msg);
      router.back();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setProgress(null);
    }
  }

  return (
    <ScrollView style={s.screen} contentContainerStyle={s.content}>
      <Card>
        <H>What are you uploading?</H>
        <View style={{ flexDirection: "row", flexWrap: "wrap", marginTop: 10 }}>
          {KINDS.map((k) => <Chip key={k.kind} label={k.label} selected={kind === k.kind} onPress={() => { setKind(k.kind); setView(k.views[0][0]); setFile(null); setError(null); setPageNumber(1); setPageText("1"); }} />)}
        </View>
        <Muted style={{ marginTop: 4, marginBottom: 6 }}>{kind === "photo" ? "Which side of the building?" : kind === "floor_plan" ? "Which level?" : "What does the model contain?"}</Muted>
        <View style={{ flexDirection: "row", flexWrap: "wrap" }}>{spec.views.map(([v, l]) => <Chip key={v} label={l} selected={view === v} onPress={() => setView(v)} />)}</View>
        <Muted>Allowed: {spec.exts.join(", ").toUpperCase()} · max {spec.maxMb} MB{kind === "model3d" ? ". Export DWG/IFC/SKP/RVT to GLB, OBJ or STL first." : ""}</Muted>
      </Card>
      <Card>
        {kind === "photo" && <Button title="Take a photo" onPress={() => fromCamera(true)} style={{ marginBottom: 8 }} />}
        {kind !== "model3d" && <Button variant="secondary" title="Choose from photos" onPress={() => fromCamera(false)} style={{ marginBottom: 8 }} />}
        <Button variant="secondary" title="Choose a file" onPress={fromFiles} />
        {file && (
          <View style={{ marginTop: 14 }}>
            <Text style={{ fontWeight: "600", color: colors.charcoal }} numberOfLines={1}>{file.name}</Text>
            <Muted>{file.size ? formatBytes(file.size) : ""}</Muted>
          </View>
        )}
      </Card>
      {isPdfPlan && (
        <Card>
          <H>PDF page number</H>
          <Muted style={{ marginTop: 4, marginBottom: 10 }}>
            Multi-page PDF blueprints can have one floor per page. Choose which page to extract for this level.
          </Muted>
          <View style={[s.row, { gap: 10 }]}>
            <Button small variant="secondary" title="−" disabled={pageNumber <= 1} onPress={() => updatePage(pageNumber - 1)} />
            <View style={{ flex: 1 }}>
              <Field
                label="Page"
                value={pageText}
                keyboardType="number-pad"
                onChangeText={(txt) => {
                  setPageText(txt);
                  const n = Number.parseInt(txt, 10);
                  if (Number.isFinite(n) && n >= 1) setPageNumber(Math.min(200, n));
                }}
                onBlur={() => setPageText(String(pageNumber))}
              />
            </View>
            <Button small variant="secondary" title="+" onPress={() => updatePage(pageNumber + 1)} />
          </View>
        </Card>
      )}
      {kind === "model3d" && file && fileExt && (
        <Card>
          <H style={{ marginBottom: 8 }}>3D model preview</H>
          <ImportedModelViewer localUri={file.uri} format={fileExt} height={240} />
        </Card>
      )}
      {error && <Notice tone="danger">{error}</Notice>}
      {kind === "photo" && <Notice>Photos give proportions and opening positions. Exact sizes need a known dimension (the building front width on the project).</Notice>}
      {progress !== null && <View style={{ marginBottom: 12 }}><ProgressBar value={progress} /><Muted style={{ marginTop: 4 }}>Uploading… {Math.round(progress * 100)}%</Muted></View>}
      <Button title="Upload and analyse" variant="accent" disabled={!file} loading={progress !== null} onPress={upload} />
    </ScrollView>
  );
}
