import type { TownActivity, TownResident } from "@/lib/study-town";
import { paintTownFigure } from "./town-figure";
import { guideScene, guideSceneIndex, studySeats, townCheckinMinutes, townScenes, townStudyHours } from "./town-scenes";

export const TOWN_REFRESH_MS = 5 * 60_000;

interface Settings { sharing: boolean; bio: string; discoverable: boolean }
interface TownRoster {
  residents: TownResident[];
  total: number;
  batches: number;
  sceneCounts: number[];
  selfLocation: { scene: number; page: number } | null;
  settings: Settings | null;
  signedIn: boolean;
}

const activityNames: Record<TownActivity, string> = {
  reading: "阅读", answering: "练题", reviewing: "复测", case: "案例练习", essay: "论文写作", checkin: "签到", studying: "浏览学习内容",
};
const partnershipLinks = {
  sent: { label: "查看已发申请", anchor: "sent-requests" },
  incoming: { label: "处理搭子申请", anchor: "incoming-requests" },
  paired: { label: "查看学习搭子", anchor: "my-partners" },
  unavailable: { label: "管理学习搭子", anchor: "my-partners" },
};

type OutdoorPose = "walking" | "sitting" | "chatting" | "hopping" | "daydreaming" | "lounging" | "stretching";
type OutdoorSpot = [x: number, y: number, pose: OutdoorPose, facing?: "right" | "left"];

// Keep conversation partners next to each other and leave room for the foreground animals.
const outdoorSpots: readonly OutdoorSpot[] = [
  [47, 92, "walking"], [16, 65, "sitting"], [45, 62, "chatting", "right"], [53, 63, "chatting", "left"],
  [74, 78, "hopping"], [83, 49, "daydreaming"], [20, 87, "lounging"], [89, 75, "stretching"],
  [8, 49, "sitting"], [31, 51, "walking"], [23, 46, "stretching"], [39, 44, "daydreaming"],
  [57, 48, "chatting", "right"], [65, 51, "chatting", "left"], [73, 44, "hopping"], [90, 59, "walking"],
  [92, 45, "lounging"], [7, 66, "walking"], [25, 68, "lounging"], [35, 89, "hopping"],
  [63, 70, "daydreaming"], [70, 62, "sitting"], [82, 69, "walking"], [80, 86, "stretching"],
  [8, 84, "lounging"], [28, 90, "sitting"], [42, 77, "daydreaming"], [52, 78, "chatting", "right"],
  [58, 81, "chatting", "left"], [65, 91, "walking"], [17, 49, "stretching"], [33, 66, "sitting"],
];

function residentName(resident: TownResident) {
  const nickname = resident.nickname || resident.profile?.nickname || `学伴 ${resident.id.slice(0, 6).toUpperCase()}`;
  return resident.mine ? `${nickname}（你）` : nickname;
}

export function connectTownResidents(town: HTMLElement, account?: string) {
  const find = <ElementType extends HTMLElement = HTMLElement>(selector: string) => town.querySelector<ElementType>(selector)!;
  const actors = Array.from(town.querySelectorAll<HTMLButtonElement>("[data-town-resident]"));
  const shell = find(".town-map-shell");
  const guideContent = town.querySelector<HTMLElement>(".town-guide-content");
  const townActivity = guideContent?.querySelector<HTMLElement>(".town-activity");
  const panel = find(".town-member-profile");
  const panelScroll = find(".town-profile-scroll");
  const viewport = find(".town-viewport");
  const header = document.querySelector(".site-header");
  const tabbar = document.querySelector(".mobile-tabbar");
  const animalNotes = town.querySelectorAll<HTMLElement>("[data-town-animal-note]");
  const sceneImage = find<HTMLImageElement>("[data-town-scenery]");
  const picker = find<HTMLDetailsElement>("[data-town-picker]");
  const pickerToggle = find("[data-town-picker] summary");
  const sceneName = find("[data-town-scene-name]");
  const scenes = [...townScenes, guideScene];
  const sceneButtons = Array.from(town.querySelectorAll<HTMLButtonElement>("[data-town-scene]"));
  const sceneCounts = Array.from(town.querySelectorAll<HTMLElement>("[data-town-scene-count]"));
  const name = find("[data-resident-name]");
  const avatar = find<HTMLImageElement>("[data-resident-avatar]");
  const initial = find("[data-resident-initial]");
  const exam = find("[data-resident-exam]");
  const bio = find("[data-resident-bio]");
  const recent = find("[data-resident-recent]");
  const activity = find("[data-resident-activity]");
  const activities = find("[data-resident-activities]");
  const counts = find("[data-resident-counts]");
  const reads = find("[data-resident-reads]");
  const answers = find("[data-resident-answers]");
  const follow = find<HTMLButtonElement>("[data-resident-follow]");
  const pair = find<HTMLButtonElement>("[data-resident-pair]");
  const partnership = find<HTMLAnchorElement>("[data-resident-partnership]");
  const following = find("[data-resident-following]");
  const details = find("#town-resident-details");
  const detailsButton = find<HTMLButtonElement>("[data-resident-details]");
  const detailsLabel = find("[data-resident-details-label]");
  const edit = find<HTMLButtonElement>("[data-resident-edit]");
  const availability = find("[data-resident-availability]");
  const memberMessage = find("[data-resident-message]");
  const rosterStatus = find("[data-roster-status]");
  const populationStatus = find("[data-town-population]");
  const signIn = find("[data-town-signin]");
  const findSelfButton = town.querySelector<HTMLButtonElement>("[data-town-find-self]");
  const findSelfStatus = find("[data-town-find-status]");
  const paging = find("[data-town-pages]");
  const previous = find<HTMLButtonElement>("[data-town-prev]");
  const next = find<HTMLButtonElement>("[data-town-next]");
  const pageLabel = find("[data-town-page]");
  const settings = town.querySelector<HTMLDetailsElement>("[data-town-settings]");
  const form = settings?.querySelector<HTMLFormElement>("form");
  let residents: TownResident[] = [];
  let selectedId: string | null = null;
  let submitted = false;
  let scene = Number(town.dataset.townInitialScene);
  const sceneStorageKey = account && town.hasAttribute("data-town-remember-scene") ? `rkgx:town-scene:${account}` : null;
  let batch = 1;
  let signedIn = Boolean(account);
  let lastChecked = 0;
  let requestId = 0;
  let busy = false;
  let memberActionBusy = false;
  let settingsLoaded = false;
  let failedAvatar = "";
  const number = new Intl.NumberFormat("zh-CN");
  avatar.addEventListener("error", () => { failedAvatar = avatar.getAttribute("src") || ""; avatar.hidden = true; });

  function showStatus(element: HTMLElement, message: string) {
    if (element.textContent !== message) element.textContent = message;
    element.hidden = !message;
  }

  function closePanel(returnFocus = false) {
    const selected = actors.find((actor) => actor.dataset.residentId === selectedId);
    selectedId = null;
    panel.hidden = true;
    details.hidden = true;
    detailsLabel.textContent = "查看详情";
    detailsButton.setAttribute("aria-expanded", "false");
    selected?.setAttribute("aria-expanded", "false");
    if (returnFocus && selected && !selected.hidden && selected.tabIndex === 0) selected.focus({ preventScroll: true });
  }

  function positionPanel() {
    if (!selectedId) return;
    const actor = actors.find((item) => item.dataset.residentId === selectedId);
    if (!actor) return;

    const edge = 8;
    const gap = 10;
    const map = shell.getBoundingClientRect();
    const anchor = actor.getBoundingClientRect();
    const width = panel.offsetWidth;
    const center = anchor.left + anchor.width / 2 - map.left;
    const left = Math.max(edge, Math.min(center - width / 2, map.width - width - edge));
    const arrow = Math.max(12, Math.min(center - left, width - 12));

    const visible = window.visualViewport;
    const visibleTop = visible?.offsetTop ?? 0;
    const visibleBottom = visibleTop + (visible?.height ?? window.innerHeight);
    const top = Math.max(visibleTop, header?.getBoundingClientRect().bottom ?? 0) + edge;
    const bottom = Math.min(visibleBottom, tabbar?.getClientRects().length ? tabbar.getBoundingClientRect().top : visibleBottom) - edge;
    const above = anchor.top - gap;
    const below = anchor.bottom + gap;
    const spaceAbove = above - top;
    const spaceBelow = bottom - below;
    const opensAbove = spaceAbove >= panelScroll.scrollHeight + 2 || spaceAbove >= spaceBelow;

    panel.dataset.placement = opensAbove ? "above" : "below";
    panel.style.setProperty("--town-profile-x", `${left}px`);
    panel.style.setProperty("--town-profile-y", `${(opensAbove ? above : below) - map.top}px`);
    panel.style.setProperty("--town-profile-arrow-x", `${arrow}px`);
    panelScroll.style.maxHeight = `${Math.max(90, Math.floor(opensAbove ? spaceAbove : spaceBelow) - 2)}px`;
  }

  function renderPanel(resident: TownResident) {
    const profile = resident.profile;
    const contact = resident.contact;
    name.textContent = residentName(resident);
    initial.textContent = Array.from((resident.nickname || "").trim())[0] || "";
    avatar.hidden = !profile?.avatar || profile.avatar === failedAvatar;
    if (profile?.avatar && avatar.getAttribute("src") !== profile.avatar) avatar.src = profile.avatar;
    else if (!profile?.avatar) avatar.removeAttribute("src");
    showStatus(exam, profile?.targetExam || "");
    showStatus(bio, profile?.bio || (profile ? "" : "简介和学习统计由学伴自行公开。"));
    recent.textContent = resident.action === "walking" ? "最近学习记录"
      : resident.action === "checkin" ? `近 ${townCheckinMinutes} 分钟` : `近 ${townStudyHours} 小时`;
    activity.textContent = activityNames[resident.action === "walking" ? resident.latest : resident.action];
    activities.textContent = `过去 24 小时 · ${resident.activities.map((item) => activityNames[item]).join("、")}`;
    counts.hidden = !profile;
    reads.textContent = profile ? String(profile.reads) : "";
    answers.textContent = profile ? String(profile.answers) : "";
    follow.hidden = !contact || resident.mine;
    follow.disabled = memberActionBusy;
    follow.textContent = contact?.followed ? "取消关注" : contact?.followCost ? `关注 · 花费 ${contact.followCost} 学分` : "关注";
    following.hidden = !contact?.followed;
    pair.hidden = !(contact?.partnership === "available" && !resident.mine);
    pair.disabled = memberActionBusy;
    const link = contact && contact.partnership !== "available" ? partnershipLinks[contact.partnership] : null;
    partnership.hidden = !link || (resident.paired && contact?.partnership === "unavailable");
    if (link) {
      partnership.textContent = link.label;
      partnership.href = "/me/partners/#" + link.anchor;
    }
    edit.hidden = !(resident.mine && settings && !settings.hidden);
    showStatus(availability, resident.paired ? "已有学习搭子" : signedIn && !resident.mine && !contact ? "这位学伴暂未开放互动。" : "");
  }

  function openPanel(resident: TownResident, actor: HTMLButtonElement) {
    if (resident.id === selectedId) return;
    closePanel();
    picker.open = false;
    showStatus(memberMessage, "");
    selectedId = resident.id;
    actor.setAttribute("aria-expanded", "true");
    renderPanel(resident);
    panel.hidden = false;
    panelScroll.scrollTop = 0;
    positionPanel();
    name.focus({ preventScroll: true });
  }

  const panelObserver = new ResizeObserver(positionPanel);
  panelObserver.observe(shell);
  panelObserver.observe(panelScroll);
  window.addEventListener("scroll", positionPanel, { passive: true });
  window.addEventListener("resize", positionPanel);
  window.visualViewport?.addEventListener("resize", positionPanel);
  window.visualViewport?.addEventListener("scroll", positionPanel);

  const observer = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      const actor = entry.target as HTMLButtonElement;
      actor.tabIndex = !actor.disabled && entry.intersectionRatio > 0.55 ? 0 : -1;
    }
  }, { root: viewport, threshold: [0, 0.55] });
  actors.forEach((actor) => {
    observer.observe(actor);
    actor.addEventListener("click", () => {
      const resident = residents.find((item) => item.id === actor.dataset.residentId);
      if (resident?.id === selectedId) closePanel();
      else if (resident) openPanel(resident, actor);
    });
  });
  find("[data-resident-close]").addEventListener("click", () => closePanel(true));
  detailsButton.addEventListener("click", () => {
    details.hidden = !details.hidden;
    detailsLabel.textContent = details.hidden ? "查看详情" : "收起详情";
    detailsButton.setAttribute("aria-expanded", String(!details.hidden));
    positionPanel();
  });
  edit.addEventListener("click", () => {
    if (!settings) return;
    closePanel();
    settings.open = true;
    settings.querySelector("summary")?.focus();
  });
  town.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return;
    if (picker.open) {
      picker.open = false;
      pickerToggle.focus();
    } else if (!panel.hidden) closePanel(true);
  });
  document.addEventListener("click", (event) => {
    const target = event.target;
    if (!(target instanceof Element)) return;
    if (picker.open && !picker.contains(target)) picker.open = false;
    if (selectedId && !panel.contains(target) && target.closest("[data-town-resident]")?.getAttribute("data-resident-id") !== selectedId) {
      closePanel();
    }
  });

  function renderActors() {
    const selected = residents.find((item) => item.id === selectedId);
    if (!selected) closePanel();
    const indoors = "room" in scenes[scene];
    actors.forEach((actor, index) => {
      const resident = residents[index];
      const label = actor.querySelector<HTMLElement>(".town-resident-name")!;
      showStatus(label, resident?.nickname || "");
      const wasHidden = actor.hidden;
      actor.hidden = !resident;
      actor.disabled = !resident;
      const expanded = Boolean(resident && resident.id === selectedId);
      actor.setAttribute("aria-expanded", String(expanded));
      delete actor.dataset.townPose;
      delete actor.dataset.townFacing;
      if (!resident) {
        delete actor.dataset.residentId;
        actor.tabIndex = -1;
        actor.removeAttribute("aria-label");
        return;
      }
      actor.dataset.residentId = resident.id;
      actor.dataset.townAction = resident.action;
      actor.dataset.townShared = String(Boolean(resident.profile));
      actor.dataset.townPaired = String(resident.paired);
      const [x, y] = indoors ? studySeats[index] : outdoorSpots[index];
      if (!indoors) {
        const [, , pose, facing] = outdoorSpots[index];
        if (pose === "chatting" && facing === "right" && !residents[index + 1]) actor.dataset.townPose = "daydreaming";
        else if (pose === "walking" && resident.action === "checkin") actor.dataset.townPose = "greeting";
        else actor.dataset.townPose = pose;
        if (facing) actor.dataset.townFacing = facing;
      }
      actor.style.setProperty("--left", `${x}%`);
      actor.style.setProperty("--top", `${y}%`);
      paintTownFigure(actor, Number.parseInt(resident.id.slice(0, 8), 16));
      const markers = [resident.profile ? "公开详细资料" : "", resident.paired ? "已有搭子" : ""].filter(Boolean);
      actor.setAttribute("aria-label", `查看${residentName(resident)}的学习动态${markers.length ? "，" + markers.join("，") : ""}`);
      if (wasHidden) {
        observer.unobserve(actor);
        observer.observe(actor);
      }
    });
    if (selected) {
      renderPanel(selected);
      positionPanel();
    }
  }

  function renderRoster(data: TownRoster) {
    residents = scene === guideSceneIndex ? [] : data.residents;
    signedIn = data.signedIn;
    const { batches } = data;
    previous.disabled = batch <= 1;
    next.disabled = batch >= batches;
    paging.hidden = batches < 2;
    pageLabel.textContent = `第 ${batch} / ${batches} 批`;
    sceneCounts.forEach((count, index) => showStatus(count, `${data.sceneCounts[index]} / ${actors.length}`));
    populationStatus.textContent = `24 小时活跃 · ${number.format(data.total)} 人`;
    showStatus(rosterStatus, residents.length ? "" : "room" in scenes[scene] ? "这间学习室暂时空着。" : "这里本批暂无学伴。");
    signIn.hidden = data.signedIn;
    if (settings && form && data.settings) {
      settings.hidden = false;
      if (!settingsLoaded) {
        (form.elements.namedItem("sharing") as HTMLInputElement).checked = data.settings.sharing;
        (form.elements.namedItem("bio") as HTMLTextAreaElement).value = data.settings.bio;
        settingsLoaded = true;
      }
      find("[data-town-discoverable]").hidden = data.settings.discoverable;
    } else if (settings) settings.hidden = true;
    renderActors();
  }

  async function refresh(): Promise<TownRoster | undefined> {
    const id = ++requestId;
    busy = true;
    lastChecked = Date.now();
    previous.disabled = true;
    next.disabled = true;
    try {
      // The visitor guide shares the town-wide counts without occupying a roster scene.
      const rosterScene = scene === guideSceneIndex ? 0 : scene;
      const response = await fetch(`/labs/companions.json?scene=${rosterScene}&page=${batch}`, {
        cache: "no-store", signal: AbortSignal.timeout(8000),
      });
      if (!response.ok) throw new Error("Roster unavailable");
      const data: TownRoster = await response.json();
      if (id !== requestId) return;
      if (batch > data.batches) { batch = data.batches; return refresh(); }
      busy = false;
      renderRoster(data);
      return data;
    } catch {
      if (id !== requestId) return;
      closePanel();
      residents = [];
      renderActors();
      paging.hidden = true;
      populationStatus.textContent = "活跃人数暂未更新";
      showStatus(rosterStatus, "暂时无法获取学伴动态，稍后会重试。");
    } finally {
      if (id === requestId) busy = false;
    }
  }

  async function send(action: Record<string, string | boolean>) {
    const response = await fetch("/labs/companions.json", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...action, account }), signal: AbortSignal.timeout(8000),
    });
    const result = await response.json().catch(() => null) as {
      ok?: boolean; message?: string; followed?: boolean; pointsCharged?: number; pointsBalance?: number;
    } | null;
    if (!response.ok || !result?.ok) throw new Error(result?.message || "操作暂未完成，请重试。");
    return result;
  }

  function updateScene() {
    const selected = scenes[scene];
    shell.dataset.townActiveScene = String(scene);
    animalNotes.forEach((note) => { note.textContent = ""; });
    sceneImage.src = `/media/labs/${selected.image}`;
    sceneName.textContent = selected.name;
    viewport.setAttribute("aria-label", `${selected.name}地图`);
    sceneButtons.forEach((button, index) => button.setAttribute("aria-pressed", String(index === scene)));
    if ("room" in selected) shell.dataset.room = selected.room;
    else delete shell.dataset.room;
    if (guideContent && townActivity) {
      const parent = scene === guideSceneIndex ? guideContent : find(".town-map-heading");
      if (townActivity.parentElement !== parent) parent.insertBefore(townActivity, scene === guideSceneIndex ? guideContent.firstChild : null);
    }
    if (sceneStorageKey) {
      try { localStorage.setItem(sceneStorageKey, selected.image); } catch {}
    }
  }

  function changeGroup(nextScene: number, nextBatch: number) {
    if (scene !== nextScene) {
      scene = nextScene;
      updateScene();
    }
    batch = nextBatch;
    closePanel();
    residents = [];
    renderActors();
    showStatus(rosterStatus, "正在加载小镇学伴。");
    return refresh();
  }
  function selectScene(index: number) {
    picker.open = false;
    if (index !== scene) void changeGroup(index, batch);
    pickerToggle.focus({ preventScroll: true });
  }
  sceneButtons.forEach((button, index) => button.addEventListener("click", () => selectScene(index)));
  town.querySelectorAll<HTMLButtonElement>("[data-town-guide-scene]").forEach((button) => {
    button.addEventListener("click", () => {
      selectScene(Number(button.dataset.townGuideScene));
      town.scrollIntoView({ block: "start", behavior: "instant" });
    });
  });
  previous.addEventListener("click", () => void changeGroup(scene, batch - 1));
  next.addEventListener("click", () => void changeGroup(scene, batch + 1));

  findSelfButton?.addEventListener("click", async () => {
    findSelfButton.disabled = true;
    showStatus(findSelfStatus, "");
    try {
      let roster = await refresh();
      for (let attempt = 0; attempt < 2; attempt++) {
        const location = roster?.selfLocation;
        if (!location || (location.scene === scene && location.page === batch)) break;
        roster = await changeGroup(location.scene, location.page);
      }
      if (!roster) {
        showStatus(findSelfStatus, "暂时无法查找，请稍后再试。");
        return;
      }
      if (!roster.signedIn) {
        showStatus(findSelfStatus, "请登录后查找你的小人。");
        return;
      }
      if (!roster.selfLocation) {
        showStatus(findSelfStatus, "开始学习后，你的小人就会出现。");
        return;
      }
      const index = residents.findIndex((resident) => resident.mine);
      if (index === -1) {
        showStatus(findSelfStatus, "你的位置刚更新，再点一次就能找到。");
        return;
      }
      actors[index].scrollIntoView({ block: "nearest" });
      if (selectedId === residents[index].id) name.focus({ preventScroll: true });
      else openPanel(residents[index], actors[index]);
    } finally {
      findSelfButton.disabled = false;
    }
  });

  async function contact(relationship: "follow" | "pair") {
    const resident = residents.find((item) => item.id === selectedId);
    if (!resident?.contact || resident.mine || memberActionBusy) return;
    const action = relationship === "pair" ? "pair" : resident.contact.followed ? "unfollow" : "follow";
    memberActionBusy = true;
    renderPanel(resident);
    try {
      const result = await send({ action, residentId: resident.id });
      const current = residents.find((item) => item.id === resident.id)?.contact;
      if (current) {
        if (action === "pair") current.partnership = "sent";
        else {
          current.followed = result.followed === true;
          if (action === "follow") current.followCost = 0;
        }
      }
      const wallet = document.querySelector("[data-wallet-points]");
      if (wallet && typeof result.pointsBalance === "number") wallet.textContent = String(result.pointsBalance);
      if (selectedId === resident.id) {
        const message = action === "pair" ? "搭子申请已发出。" : result.pointsCharged
          ? `已关注，扣除 ${result.pointsCharged} 学分。` : result.followed ? "已加入关注。" : "已取消关注。";
        showStatus(memberMessage, message);
      }
      void refresh();
    } catch (error) {
      if (selectedId === resident.id) showStatus(memberMessage, error instanceof Error ? error.message : "操作暂未完成，请重试。");
    } finally {
      memberActionBusy = false;
      const current = residents.find((item) => item.id === selectedId);
      if (current) renderPanel(current);
    }
  }
  follow.addEventListener("click", () => void contact("follow"));
  pair.addEventListener("click", () => void contact("pair"));

  form?.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (submitted) return;
    submitted = true;
    const values = new FormData(form);
    const status = find("[data-town-settings-status]");
    const save = form.querySelector<HTMLButtonElement>("button[type=submit]")!;
    save.disabled = true;
    try {
      await send({ action: "settings", sharing: values.get("sharing") === "on", bio: String(values.get("bio") ?? "") });
      showStatus(status, "小镇资料已保存。");
      settingsLoaded = false;
      await refresh();
    } catch (error) {
      showStatus(status, error instanceof Error ? error.message : "小镇资料暂未保存，请重试。");
    } finally {
      submitted = false;
      save.disabled = false;
    }
  });

  const refreshVisible = () => { if (!busy && !document.hidden) void refresh(); };
  if (sceneStorageKey) {
    try {
      const lastImage = localStorage.getItem(sceneStorageKey);
      const lastScene = townScenes.findIndex(({ image }) => image === lastImage);
      if (lastScene >= 0) scene = lastScene;
    } catch {}
    updateScene();
  }
  void refresh();
  window.setInterval(refreshVisible, TOWN_REFRESH_MS);
  document.addEventListener("visibilitychange", () => {
    if (Date.now() - lastChecked >= TOWN_REFRESH_MS) refreshVisible();
  });
}
