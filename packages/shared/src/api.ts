// Platform-agnostic API client used by the web app (cookie sessions through the Next.js proxy)
// and the mobile app (bearer tokens with automatic refresh).
import type { HomeScene } from "./home-scene";
import type {
  ActivityItem, ApplyTemplateResponse, ApplyZoneRequest, Approval, AuthResponse, BuildingInput, Comment, CopilotParseRequest, CopilotParseResponse, CopilotRequest, CopilotResponse, Customer, DashboardData, DesignTemplate,
  DimensionUnit, Elevation, ElevationDesign, ElevationDetail, ElevationFeedbackResponse, ElevationVersion, FacadeAdvisorRequest, FacadeAdvisorResponse, GenerationJob, GeneratePreferences, InputKind,
  Issue, InteriorAiFurnishResponse, InteriorCatalog, InteriorDesign, InteriorElement, InteriorRoom, Material, Message, MixDesignsRequest, MixDesignsResponse, Notification, Page, PhotoDetectionsPatchRequest, PhotoDetectionsPatchResponse, PhotorealRenderOut, PhotorealRenderRequest, Plan, Project, ProjectInput,
  RecipeCatalogSummary, StructureGeometry, StructureSummary, StructureValidationReport, StructureVersion, StyleInfo, StyleTransferRequest, StyleTransferResponse, User, ZoneDefinition,
} from "./types";

export class ApiError extends Error {
  status: number;
  code: string;
  details: Record<string, unknown>;
  constructor(status: number, code: string, message: string, details: Record<string, unknown> = {}) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
  /** Field-level validation messages, if any. */
  get fields(): Record<string, string> {
    return (this.details?.fields as Record<string, string>) ?? {};
  }
}

export interface TokenStore {
  getAccess(): Promise<string | null> | string | null;
  getRefresh(): Promise<string | null> | string | null;
  set(access: string, refresh: string): Promise<void> | void;
  clear(): Promise<void> | void;
}

export interface ClientOptions {
  baseUrl: string; // e.g. "" (same origin) or "http://192.168.1.10:8000"
  mode: "cookie" | "bearer";
  tokens?: TokenStore; // required for bearer mode
  onUnauthorized?: () => void;
  fetchImpl?: typeof fetch;
}

type Query = Record<string, string | number | boolean | null | undefined>;

function qs(q?: Query): string {
  if (!q) return "";
  const parts = Object.entries(q)
    .filter(([, v]) => v !== undefined && v !== null && v !== "")
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`);
  return parts.length ? `?${parts.join("&")}` : "";
}

export class ApiClient {
  private opts: ClientOptions;
  private refreshing: Promise<boolean> | null = null;

  constructor(opts: ClientOptions) {
    this.opts = opts;
  }

  url(path: string, q?: Query): string {
    return `${this.opts.baseUrl}/api${path}${qs(q)}`;
  }

  /** Headers for raw requests (e.g. image loading on mobile). */
  async authHeaders(): Promise<Record<string, string>> {
    const h: Record<string, string> = {};
    if (this.opts.mode === "bearer") {
      const t = await this.opts.tokens?.getAccess();
      if (t) h.Authorization = `Bearer ${t}`;
    } else {
      h["X-Requested-With"] = "aes-web";
    }
    return h;
  }

  async request<T>(method: string, path: string, opts: { body?: unknown; query?: Query; form?: FormData; raw?: boolean; retry?: boolean; quiet?: boolean } = {}): Promise<T> {
    const f = this.opts.fetchImpl ?? fetch;
    const headers: Record<string, string> = { Accept: "application/json", ...(await this.authHeaders()) };
    let body: BodyInit | undefined;
    if (opts.form) body = opts.form;
    else if (opts.body !== undefined) {
      headers["Content-Type"] = "application/json";
      body = JSON.stringify(opts.body);
    }
    let res: Response;
    try {
      res = await f(this.url(path, opts.query), {
        method, headers, body, credentials: this.opts.mode === "cookie" ? "same-origin" : "omit",
      });
    } catch {
      throw new ApiError(0, "network_error", "Cannot reach the server. Check your connection and try again.");
    }
    if (res.status === 401 && opts.retry !== false && !path.startsWith("/auth/login") && !path.startsWith("/auth/refresh")) {
      if (await this.tryRefresh()) return this.request<T>(method, path, { ...opts, retry: false });
      // `quiet` requests (the session probe) report "signed out" to the caller instead of triggering the global handler.
      if (!opts.quiet) this.opts.onUnauthorized?.();
    }
    if (!res.ok) {
      let err: ApiError;
      try {
        const data = await res.json();
        err = new ApiError(res.status, data?.error?.code ?? "error", data?.error?.message ?? res.statusText, data?.error?.details ?? {});
      } catch {
        err = new ApiError(res.status, "error", res.statusText || "Request failed");
      }
      throw err;
    }
    if (opts.raw) return res as unknown as T;
    if (res.status === 204) return undefined as T;
    return (await res.json()) as T;
  }

  private async tryRefresh(): Promise<boolean> {
    if (!this.refreshing) {
      this.refreshing = (async () => {
        try {
          if (this.opts.mode === "bearer") {
            const rt = await this.opts.tokens?.getRefresh();
            if (!rt) return false;
            const r = await this.request<AuthResponse>("POST", "/auth/refresh", { body: { refresh_token: rt }, retry: false });
            await this.opts.tokens?.set(r.access_token, r.refresh_token);
          } else {
            await this.request<AuthResponse>("POST", "/auth/refresh", { retry: false });
          }
          return true;
        } catch {
          if (this.opts.mode === "bearer") await this.opts.tokens?.clear();
          return false;
        } finally {
          setTimeout(() => (this.refreshing = null), 0);
        }
      })();
    }
    return this.refreshing;
  }

  get = <T>(p: string, query?: Query) => this.request<T>("GET", p, { query });
  post = <T>(p: string, body?: unknown, query?: Query) => this.request<T>("POST", p, { body, query });
  patch = <T>(p: string, body?: unknown) => this.request<T>("PATCH", p, { body });
  put = <T>(p: string, body?: unknown) => this.request<T>("PUT", p, { body });
  del = <T = void>(p: string) => this.request<T>("DELETE", p);

  // ---------------------------------------------------------------- auth
  auth = {
    register: (b: { email: string; password: string; full_name: string; company?: string }) => this.post<Message>("/auth/register", b),
    login: async (email: string, password: string) => {
      const r = await this.post<AuthResponse>("/auth/login", { email, password });
      if (this.opts.mode === "bearer") await this.opts.tokens?.set(r.access_token, r.refresh_token);
      return r;
    },
    logout: async () => {
      const rt = this.opts.mode === "bearer" ? await this.opts.tokens?.getRefresh() : undefined;
      try {
        await this.post<Message>("/auth/logout", rt ? { refresh_token: rt } : undefined);
      } finally {
        if (this.opts.mode === "bearer") await this.opts.tokens?.clear();
      }
    },
    /** Session probe: resolves the signed-in user or rejects with 401 without calling `onUnauthorized`. */
    me: () => this.request<User>("GET", "/auth/me", { quiet: true }),
    updateMe: (b: Partial<Pick<User, "full_name" | "phone" | "company">>) => this.patch<User>("/auth/me", b),
    verifyEmail: (token: string) => this.post<Message>("/auth/verify-email", { token }),
    resendVerification: () => this.post<Message>("/auth/resend-verification"),
    forgotPassword: (email: string) => this.post<Message>("/auth/forgot-password", { email }),
    resetPassword: (token: string, password: string) => this.post<Message>("/auth/reset-password", { token, password }),
    changePassword: async (current_password: string, new_password: string) => {
      const r = await this.post<AuthResponse>("/auth/change-password", { current_password, new_password });
      if (this.opts.mode === "bearer") await this.opts.tokens?.set(r.access_token, r.refresh_token);
      return r;
    },
    logoutAll: () => this.post<Message>("/auth/logout-all"),
  };

  dashboard = () => this.get<DashboardData>("/dashboard");

  // ---------------------------------------------------------------- customers
  customers = {
    list: (q?: Query) => this.get<Page<Customer>>("/customers", q),
    get: (id: string) => this.get<Customer>(`/customers/${id}`),
    create: (b: Partial<Customer>) => this.post<Customer>("/customers", b),
    update: (id: string, b: Partial<Customer>) => this.patch<Customer>(`/customers/${id}`, b),
    remove: (id: string) => this.del(`/customers/${id}`),
    history: (id: string) => this.get<{ customer: Customer; projects: Project[]; decisions: (Approval & { project_id: string })[] }>(`/customers/${id}/history`),
    invite: (id: string) => this.post<Message>(`/customers/${id}/invite`),
  };

  // ---------------------------------------------------------------- projects
  projects = {
    list: (q?: Query) => this.get<Page<Project>>("/projects", q),
    get: (id: string) => this.get<Project>(`/projects/${id}`),
    create: (b: ProjectInput) => this.post<Project>("/projects", b),
    update: (id: string, b: Partial<ProjectInput> & { status?: string; allow_customer_downloads?: boolean }) => this.patch<Project>(`/projects/${id}`, b),
    remove: (id: string) => this.del(`/projects/${id}`),
    share: (id: string) => this.post<Message>(`/projects/${id}/share`),
    unshare: (id: string) => this.post<Message>(`/projects/${id}/unshare`),
    activity: (id: string) => this.get<ActivityItem[]>(`/projects/${id}/activity`),
    exportPdfUrl: (id: string, elevationIds?: string[]) => this.url(`/projects/${id}/export/pdf`, { elevation_ids: elevationIds?.join(",") }),
  };

  // ---------------------------------------------------------------- uploads
  uploads = {
    list: (projectId: string) => this.get<BuildingInput[]>(`/projects/${projectId}/uploads`),
    upload: (projectId: string, file: Blob | { uri: string; name: string; type: string }, name: string, kind: InputKind, view: string, frontEdge = "bottom", pageNumber = 1) => {
      const fd = new FormData();
      fd.append("file", file as Blob, name);
      fd.append("kind", kind);
      fd.append("view", view);
      fd.append("front_edge", frontEdge);
      fd.append("page_number", String(pageNumber));
      return this.request<BuildingInput>("POST", `/projects/${projectId}/uploads`, { form: fd });
    },
    fileUrl: (id: string) => this.url(`/uploads/${id}/file`),
    overlayUrl: (id: string) => this.url(`/uploads/${id}/overlay`),
    pdfPages: (id: string) => this.get<{ input_id: string; total_pages: number; pages: { page: number; width_pt: number; height_pt: number; width_mm: number; height_mm: number }[] }>(`/uploads/${id}/pdf-pages`),
    pdfPageUrl: (id: string, page: number) => this.url(`/uploads/${id}/pdf-pages/${page}`),
    update: (id: string, b: { view?: string; assigned_floor?: number; page_number?: number; front_edge?: "bottom" | "top" | "left" | "right"; reanalyze?: boolean }) =>
      this.patch<BuildingInput>(`/uploads/${id}`, b),
    calibrate: (id: string, b: { method: "two_point" | "drawing_scale" | "ocr_dimension"; point1?: { x: number; y: number }; point2?: { x: number; y: number }; real_distance?: number; input_unit?: DimensionUnit; drawing_scale_ratio?: string; apply_to_project?: boolean }) =>
      this.post<BuildingInput>(`/floor-plans/${id}/calibrate`, b),
    updateFootprint: (id: string, b: { polygon_norm: [number, number][]; courtyards_norm?: [number, number][][]; walls?: Record<string, unknown>[]; confirm?: boolean }) =>
      this.patch<BuildingInput>(`/floor-plans/${id}/footprint`, b),
    updatePhotoDetections: (id: string, b: PhotoDetectionsPatchRequest) =>
      this.patch<PhotoDetectionsPatchResponse>(`/uploads/${id}/photo-detections`, b),
    updatePhotoCorrections: (id: string, b: PhotoDetectionsPatchRequest) =>
      this.patch<PhotoDetectionsPatchResponse>(`/uploads/${id}/photo-corrections`, b),
    remove: (id: string) => this.del(`/uploads/${id}`),
    reanalyze: (id: string, frontEdge?: string, pageNumber?: number) =>
      this.post<GenerationJob>(`/uploads/${id}/reanalyze`, undefined, { front_edge: frontEdge, page_number: pageNumber }),
  };

  // ---------------------------------------------------------------- structure
  structures = {
    get: (projectId: string) => this.get<StructureSummary>(`/projects/${projectId}/structure`),
    version: (id: string) => this.get<StructureVersion>(`/structure-versions/${id}`),
    analyze: (projectId: string, rebuild = false) => this.post<GenerationJob>(`/projects/${projectId}/structure/analyze`, { rebuild }),
    fromProject: (projectId: string) => this.post<StructureVersion>(`/projects/${projectId}/structure/from-project`),
    rebuild3d: (projectId: string, opts?: { accept_preliminary?: boolean; preserve_manual_edits?: boolean }) =>
      this.post<StructureVersion>(`/projects/${projectId}/structure/rebuild-3d`, opts ?? {}),
    restore: (projectId: string, versionId: string) =>
      this.post<StructureVersion>(`/projects/${projectId}/structure/restore/${versionId}`),
    validation: (versionId: string) => this.get<StructureValidationReport>(`/structure-versions/${versionId}/validation`),
    homeScene: (versionId: string) => this.get<HomeScene>(`/structure-versions/${versionId}/home-scene`),
    save: (projectId: string, geometry: StructureGeometry, confirm: boolean, notes?: string) =>
      this.post<StructureVersion>(`/projects/${projectId}/structure/versions`, { geometry, confirm, notes }),
    confirm: (versionId: string) => this.post<StructureVersion>(`/structure-versions/${versionId}/confirm`),
    suggestOpenings: (projectId: string) => this.post<{ openings: StructureGeometry["openings"]; note: string }>(`/projects/${projectId}/structure/suggest-openings`),
  };

  // ---------------------------------------------------------------- elevations
  elevations = {
    recipeCatalog: () => this.get<RecipeCatalogSummary>("/elevations/recipe-catalog"),
    getRecipeCatalog: () => this.get<RecipeCatalogSummary>("/elevations/recipe-catalog"),
    styles: () => this.get<StyleInfo[]>("/elevations/styles"),
    aiStatus: () => this.get<{ available: boolean; provider: string | null; reason?: string }>("/elevations/ai-status"),
    getZoneOptions: () => this.get<ZoneDefinition[]>("/elevations/zone-options"),
    applyZone: (id: string, body: ApplyZoneRequest) => this.post<ElevationVersion>(`/elevations/${id}/apply-zone`, body),
    mixDesigns: (body: MixDesignsRequest) => this.post<MixDesignsResponse>("/elevations/mix", body),
    submitFeedback: (id: string, value: "like" | "dislike") =>
      this.post<ElevationFeedbackResponse>(`/elevations/${id}/feedback`, { value }),
    saveAsTemplate: (id: string, name: string) =>
      this.post<DesignTemplate>(`/elevations/${id}/save-as-template`, { name }),
    listTemplates: () => this.get<DesignTemplate[]>("/templates"),
    applyTemplate: (projectId: string, templateId: string) =>
      this.post<ApplyTemplateResponse>(`/projects/${projectId}/apply-template/${templateId}`),
    generate: (projectId: string, b: { styles: string[]; count: number; preferences: GeneratePreferences; structure_version_id?: string; allow_preliminary?: boolean }) =>
      this.post<GenerationJob>(`/projects/${projectId}/elevations/generate`, b),
    list: (projectId: string, q?: Query) => this.get<Elevation[]>(`/projects/${projectId}/elevations`, q),
    get: (id: string) => this.get<ElevationDetail>(`/elevations/${id}`),
    homeScene: (id: string) => this.get<HomeScene>(`/elevations/${id}/home-scene`),
    compare: (ids: string[]) => this.get<Elevation[]>("/elevations/compare", { ids: ids.join(",") }),
    saveVersion: (id: string, design: ElevationDesign, change_summary: string, resolves_comment_id?: string) =>
      this.post<ElevationVersion>(`/elevations/${id}/versions`, { design, change_summary, resolves_comment_id }),
    restore: (id: string, versionId: string) => this.post<ElevationVersion>(`/elevations/${id}/restore/${versionId}`),
    rename: (id: string, name: string) => this.patch<Elevation>(`/elevations/${id}`, { name }),
    remove: (id: string) => this.del(`/elevations/${id}`),
    share: (id: string) => this.post<Elevation>(`/elevations/${id}/share`),
    unshare: (id: string) => this.post<Elevation>(`/elevations/${id}/unshare`),
    favorite: (id: string) => this.post<Elevation>(`/elevations/${id}/favorite`),
    decide: (id: string, decision: "approved" | "rejected", note?: string) => this.post<Elevation>(`/elevations/${id}/decision`, { decision, note }),
    reopen: (id: string) => this.post<Elevation>(`/elevations/${id}/reopen`),
    rebase: (id: string) => this.post<Message>(`/elevations/${id}/rebase`),
    duplicate: (id: string, name?: string) => this.post<Elevation>(`/elevations/${id}/duplicate`, name ? { name } : undefined),
    regenerate: (id: string) => this.post<ElevationVersion>(`/elevations/${id}/regenerate`),
    parseCopilotIntent: (id: string, body: CopilotParseRequest) =>
      this.post<CopilotParseResponse>(`/elevations/${id}/copilot/parse`, body),
    copilot: (id: string, body: CopilotRequest) => this.post<CopilotResponse>(`/elevations/${id}/copilot`, body),
    styleTransfer: (id: string, body: StyleTransferRequest) =>
      this.post<StyleTransferResponse>(`/elevations/${id}/style-transfer`, body),
    advisor: (id: string, body: FacadeAdvisorRequest) =>
      this.post<FacadeAdvisorResponse>(`/elevations/${id}/advisor`, body),
    photorealRender: (id: string, body: PhotorealRenderRequest) =>
      this.post<PhotorealRenderOut>(`/elevations/${id}/photoreal-render`, body),
    photorealRenders: (id: string) => this.get<PhotorealRenderOut[]>(`/elevations/${id}/photoreal-renders`),
    scheduleUrl: (id: string) => this.url(`/elevations/${id}/schedule`),
    uploadSnapshot: (versionId: string, png: Blob | { uri: string; name: string; type: string }) => {
      const fd = new FormData();
      fd.append("file", png as Blob, "snapshot.png");
      return this.request<ElevationVersion>("PUT", `/elevation-versions/${versionId}/snapshot`, { form: fd });
    },
    snapshotUrl: (versionId: string) => this.url(`/elevation-versions/${versionId}/snapshot`),
    conceptUrl: (versionId: string) => this.url(`/elevation-versions/${versionId}/concept`),
    conceptRender: (versionId: string) => this.post<GenerationJob>(`/elevation-versions/${versionId}/concept-render`),
  };

  interiors = {
    catalog: () => this.get<InteriorCatalog>("/interiors/catalog"),
    get: (projectId: string, structureVersionId?: string) =>
      this.get<InteriorDesign>(`/projects/${projectId}/interior`, { structure_version_id: structureVersionId }),
    save: (
      projectId: string,
      body: { structure_version_id?: string | null; rooms: InteriorRoom[]; elements: InteriorElement[] },
    ) => this.put<InteriorDesign>(`/projects/${projectId}/interior`, body),
    aiFurnish: (
      projectId: string,
      preset: "Warm Modern Indian" | "Chettinad Classic" | "Minimalist Studio" = "Warm Modern Indian",
      structureVersionId?: string,
    ) =>
      this.post<InteriorAiFurnishResponse>(`/projects/${projectId}/interior/ai-furnish`, {
        preset,
        structure_version_id: structureVersionId,
      }),
  };

  materials = {
    list: (q?: Query) => this.get<Material[]>("/materials", q),
    create: (b: Omit<Material, "id">) => this.post<Material>("/materials", b),
    update: (id: string, b: Omit<Material, "id">) => this.put<Material>(`/materials/${id}`, b),
  };

  comments = {
    list: (projectId: string, elevationId?: string) => this.get<Comment[]>(`/projects/${projectId}/comments`, { elevation_id: elevationId }),
    create: (projectId: string, b: { body: string; elevation_id?: string | null; kind?: Comment["kind"] }) =>
      this.post<Comment>(`/projects/${projectId}/comments`, b),
    resolve: (id: string) => this.post<Comment>(`/comments/${id}/resolve`),
    remove: (id: string) => this.del(`/comments/${id}`),
  };

  approvals = { list: (projectId: string) => this.get<Approval[]>(`/projects/${projectId}/approvals`) };

  notifications = {
    list: (q?: Query) => this.get<Page<Notification>>("/notifications", q),
    unreadCount: () => this.get<{ count: number }>("/notifications/unread-count"),
    read: (id: string) => this.post<Notification>(`/notifications/${id}/read`),
    readAll: () => this.post<{ updated: number }>("/notifications/read-all"),
  };

  jobs = {
    list: (q?: Query) => this.get<GenerationJob[]>("/generation-jobs", q),
    get: (id: string) => this.get<GenerationJob>(`/generation-jobs/${id}`),
    cancel: (id: string) => this.post<GenerationJob>(`/generation-jobs/${id}/cancel`),
    retry: (id: string) => this.post<GenerationJob>(`/generation-jobs/${id}/retry`),
    /** Poll until the job finishes (or timeout). */
    wait: async (id: string, onProgress?: (j: GenerationJob) => void, timeoutMs = 180_000): Promise<GenerationJob> => {
      const start = Date.now();
      let delay = 600;
      for (;;) {
        const j = await this.get<GenerationJob>(`/generation-jobs/${id}`);
        onProgress?.(j);
        if (["succeeded", "failed", "cancelled"].includes(j.status)) return j;
        if (Date.now() - start > timeoutMs) throw new ApiError(408, "timeout", "The job is taking longer than expected. Check back shortly.");
        await new Promise((r) => setTimeout(r, delay));
        delay = Math.min(delay * 1.4, 3000);
      }
    },
  };

  issues = {
    create: (b: { subject: string; body: string; project_id?: string }) => this.post<Issue>("/issues", b),
    mine: () => this.get<Issue[]>("/issues/mine"),
  };

  admin = {
    stats: () => this.get<{ users: Record<string, number>; projects: number; elevations: number; jobs: Record<string, number>; jobs_last_7_days: number; open_issues: number }>("/admin/stats"),
    users: (q?: Query) => this.get<Page<User>>("/admin/users", q),
    updateUser: (id: string, b: { role?: string; is_active?: boolean; plan_code?: string; generation_limit_override?: number | null; subscription_status?: string }) =>
      this.patch<User>(`/admin/users/${id}`, b),
    projects: (q?: Query) => this.get<Page<{ id: string; name: string; status: string; designer: string; customer: string | null; floors: number; updated_at: string }>>("/admin/projects", q),
    jobs: (q?: Query) => this.get<Page<GenerationJob>>("/admin/jobs", q),
    plans: () => this.get<Plan[]>("/admin/plans"),
    createPlan: (b: Omit<Plan, "id">) => this.post<Plan>("/admin/plans", b),
    updatePlan: (id: string, b: Omit<Plan, "id">) => this.put<Plan>(`/admin/plans/${id}`, b),
    activity: (q?: Query) => this.get<ActivityItem[]>("/admin/activity", q),
    issues: (q?: Query) => this.get<Issue[]>("/admin/issues", q),
    updateIssue: (id: string, b: { status: Issue["status"]; admin_note?: string }) => this.patch<Issue>(`/admin/issues/${id}`, b),
  };
}
