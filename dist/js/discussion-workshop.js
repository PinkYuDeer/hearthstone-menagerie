(() => {
  'use strict';
  const categories = Object.freeze({'website-theme':'网站主题','skin-effect':'皮肤特效',other:'其他'});
  const slots = Object.freeze([
    {id:'seat',label:'入座背景',size:'960 × 600',ratio:'8 / 5',caption:'为选手姓名与状态留出清晰位置'},
    {id:'leaderboard-long',label:'积分榜长条',size:'1600 × 240',ratio:'20 / 3',caption:'长条适合宽屏积分榜，左右预留姓名与分数'},
    {id:'leaderboard-short',label:'积分榜短条',size:'800 × 240',ratio:'10 / 3',caption:'短条适合紧凑积分榜，与长条保持同一主题'},
    {id:'champion',label:'结算第一名大图',size:'1600 × 900',ratio:'16 / 9',caption:'用完整画面迎接冠军，中央留出姓名'},
  ]);
  const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
  const drafts = new WeakMap();
  const format = () => globalThis.ZooWorkshopImageFormat;
  const ratioHelp = slot => { const range = format()?.ratioRange(slot); return range ? ` · 比例 ${range.ratio}，可接受 ${range.text}` : ''; };
  const archiveLimit = 20 * 1024 * 1024;
  const safeImage = image => image && slots.some(slot => slot.id === image.slot)
    && /^\/api\/discussions\/images\/[\da-f-]{36}$/i.test(image.url || '');
  const safeArchive = archive => archive && /^[\da-f-]{36}$/i.test(archive.id || '')
    && archive.url === `/api/discussions/archives/${archive.id}` && typeof archive.name === 'string' && /\.zip$/i.test(archive.name)
    && Number.isSafeInteger(archive.size) && archive.size > 0 && archive.size <= archiveLimit;
  const archiveSize = size => size < 1024 * 1024 ? `${Math.ceil(size / 1024)} KiB` : `${(size / (1024 * 1024)).toFixed(2)} MiB`;
  function example(slot) {
    return `<iframe class="workshop-example" src="/workshop-preview.html#${slot.id}" title="${slot.label}构图示例 · 来自实际页面" data-workshop-example="${slot.id}" loading="lazy" tabindex="-1" sandbox="allow-scripts allow-same-origin"></iframe>`;
  }
  const attachments = () => '<section class="workshop-upload workshop-archive" data-workshop-archive hidden aria-label="网站主题 ZIP，可选"><header><h3>附件（可选）</h3><p class="field-help">可附上 1 个 ZIP 压缩文件，最多 20 MB，供大家下载参考。</p></header><label class="workshop-file-label"><span>选择 ZIP（可选）</span><input type="file" accept=".zip,application/zip,application/x-zip-compressed" data-workshop-archive-file aria-label="网站主题 ZIP，可选"></label><div class="workshop-archive-file" data-workshop-archive-preview hidden></div><p class="form-error" data-workshop-archive-error role="alert" hidden></p><p class="workshop-archive-status field-help" data-workshop-archive-status role="status" aria-live="polite"></p><button class="button subtle small" type="button" data-workshop-archive-remove hidden>移除 ZIP</button></section>';
  function fields(topic, {skinCreative = false, category: preferredCategory} = {}) {
    const category = topic?.workshopCategory || (skinCreative ? 'skin-effect' : Object.hasOwn(categories,preferredCategory) ? preferredCategory : 'website-theme');

    return `<fieldset class="topic-choice-group workshop-category" data-workshop-field hidden><legend class="field-label">工坊分类</legend><div class="field-grid">${Object.entries(categories).map(([value,label]) => `<label class="identity-choice"><input type="radio" name="workshopCategory" value="${value}"${category === value ? ' checked' : ''}> ${label}</label>`).join('')}</div><p class="field-help">静态图片创意被采纳并制作上线后，全园所有人都可以使用。</p></fieldset><section class="workshop-upload" data-workshop-images hidden aria-label="同系列皮肤图片，可选"><header><h3>让同一片想象，出现在四个地方。</h3><p class="field-help">图片可选，描述必填。可提供同系列的 0–4 张静态图片（PNG、JPEG、WebP、GIF 或 AVIF），每张最多 2 MiB；比例需接近建议值，下方复用真实页面与星空素材。</p></header><div class="workshop-upload-grid">${slots.map(slot => `<article class="workshop-upload-slot" data-workshop-slot="${slot.id}"><div class="workshop-example-wrap" style="--workshop-ratio:${slot.ratio}">${example(slot)}</div><h4>${slot.label}</h4><p class="field-help">建议 ${slot.size} px${ratioHelp(slot.id)} · ${slot.caption}</p><label class="workshop-file-label"><span>选择图片（可选）</span><input type="file" accept="${format()?.accept || 'image/*'}" data-workshop-file="${slot.id}" aria-label="${slot.label}图片，可选"></label><div class="workshop-file-preview" data-workshop-preview="${slot.id}" hidden></div><p class="form-error" data-workshop-error="${slot.id}" role="alert" hidden></p><button class="button subtle small" type="button" data-workshop-remove="${slot.id}" hidden>移除图片</button></article>`).join('')}</div><p class="workshop-upload-status field-help" data-workshop-status role="status" aria-live="polite"></p><div class="workshop-upload-actions"><button class="button outline small" type="button" data-workshop-browse-draft>预览</button></div></section>`;
  }
  function draw(form, slot) {
    const draft = drafts.get(form), item = draft?.images.get(slot), error = draft?.errors.get(slot);
    const preview = form.querySelector(`[data-workshop-preview="${slot}"]`);
    if (preview) {
      preview.hidden = !item;
      preview.innerHTML = item ? `<img src="${esc(item.dataUrl || item.url)}" alt="${esc(slots.find(value => value.id === slot).label)}投稿预览"><span>${esc(item.name || '创意图片')}${item.width && item.height ? ` · ${item.width} × ${item.height}` : ''}</span>` : '';
    }
    const remove = form.querySelector(`[data-workshop-remove="${slot}"]`);
    if (remove) remove.hidden = !item && !error;
    const message = form.querySelector(`[data-workshop-error="${slot}"]`);
    if (message) { message.hidden = !error; message.textContent = error || ''; }
    const status = form.querySelector('[data-workshop-status]');
    if (status) status.textContent = draft.pending.size ? '正在读取图片…' : `已选择 ${draft.images.size} / 4 张，同一议题中的图片视为同一系列。`;
    const browse = form.querySelector('[data-workshop-browse-draft]');
    if (browse) browse.disabled = draft.pending.size > 0;
  }
  function drawArchive(form) {
    const draft = drafts.get(form), archive = draft?.archive;
    const preview = form.querySelector('[data-workshop-archive-preview]');
    if (preview) { preview.hidden = !archive; preview.textContent = archive ? `${archive.name} · ${archiveSize(archive.size)}` : ''; }
    const error = form.querySelector('[data-workshop-archive-error]');
    if (error) { error.hidden = !draft.archiveError; error.textContent = draft.archiveError || ''; }
    const status = form.querySelector('[data-workshop-archive-status]');
    if (status) status.textContent = draft.archivePending ? '正在读取 ZIP…' : archive ? '已选择 1 个 ZIP 文件。' : '尚未选择 ZIP 文件。';
    const remove = form.querySelector('[data-workshop-archive-remove]');
    if (remove) remove.hidden = !archive && !draft.archiveError && !draft.archivePending;
  }
  const readFile = (file, message = '图片读取失败，请重新选择。') => new Promise((resolve,reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error(message));
    reader.readAsDataURL(file);
  });
  function removeArchive(form) {
    const draft = drafts.get(form); if (!draft) return;
    draft.archiveVersion++; draft.archivePending = false; draft.archive = null; draft.archiveError = '';
    const input = form.querySelector('[data-workshop-archive-file]'); if (input) input.value = '';
    drawArchive(form);
  }
  async function chooseArchive(form, input) {
    const draft = drafts.get(form), file = input.files?.[0];
    if (!draft || !file || form.elements.kind.value !== 'workshop' || form.elements.workshopCategory?.value !== 'website-theme') return;
    const version = ++draft.archiveVersion;
    draft.archiveError = ''; draft.archivePending = false;
    if (input.files.length !== 1 || !/\.zip$/i.test(file.name) || !['','application/zip','application/x-zip-compressed','application/octet-stream'].includes(file.type || '')) draft.archiveError = '请选择 1 个 ZIP 压缩文件。';
    else if (!file.size || file.size > archiveLimit) draft.archiveError = 'ZIP 须大于 0 且不超过 20 MB。';
    if (draft.archiveError) { input.value = ''; drawArchive(form); return; }
    const current = () => drafts.get(form) === draft && draft.archiveVersion === version && form.isConnected !== false
      && form.elements.kind.value === 'workshop' && form.elements.workshopCategory?.value === 'website-theme';
    draft.archivePending = true; drawArchive(form);
    try {
      const raw = await readFile(file,'ZIP 读取失败，请重新选择。');
      if (!current()) return;
      const data = /^data:(?:application\/(?:zip|x-zip-compressed|octet-stream))?;base64,([a-z\d+/=]+)$/i.exec(raw);
      if (!data) throw new Error('请选择有效的 ZIP 文件。');
      draft.archive = {name:file.name,size:file.size,dataUrl:`data:application/zip;base64,${data[1]}`};
    } catch (error) { if (current()) draft.archiveError = error.message; }
    finally { if (current()) { draft.archivePending = false; drawArchive(form); } }
  }
  async function choose(form, input) {
    const draft = drafts.get(form), slot = input.dataset.workshopFile, file = input.files?.[0];
    if (!draft || !slots.some(value => value.id === slot) || !file) return;
    const version = (draft.versions.get(slot) || 0) + 1; draft.versions.set(slot,version);
    draft.errors.delete(slot); draft.pending.delete(slot);
    if (!file.size || file.size > 2 * 1024 * 1024) { draft.errors.set(slot,'每张图片须大于 0 且不超过 2 MiB。'); input.value = ''; draw(form,slot); return; }
    draft.pending.add(slot); draw(form,slot);
    try {
      const image = await inspectFile(file, slot, () => draft.versions.get(slot) === version);
      if (image) draft.images.set(slot,image);
    } catch (error) { if (draft.versions.get(slot) === version) draft.errors.set(slot,error.message); }
    finally { if (draft.versions.get(slot) === version) { draft.pending.delete(slot); draw(form,slot); } }
  }
  // Never trust the file name or browser MIME: a WeChat JPEG saved as .png is
  // relabelled from its bytes so the preview and server see the real format.
  async function inspectFile(file, slot, current) {
    const helper = format();
    if (!helper) throw new Error('图片检查组件未加载，请刷新页面后重试。');
    const read = await readFile(file);
    if (!current()) return null;
    const prefix = /^data:[^,]*;base64,/.exec(read), base64 = prefix ? read.slice(prefix[0].length) : '';
    const bytes = helper.decode(base64), info = bytes && helper.inspect(bytes);
    if (!info) throw new Error('请选择 PNG、JPEG、WebP、GIF 或 AVIF 静态图片。');
    if (info.animated) throw new Error('暂不支持动图，请选择静态图片。');
    if (info.width > 4096 || info.height > 4096 || info.width * info.height > 8388608) throw new Error('图片尺寸须在 4096×4096 以内且不超过 8,388,608 像素。');
    const ratio = helper.ratioError(slot,info.width,info.height);
    if (ratio) throw new Error(ratio + '。');
    const dataUrl = `data:${info.mime};base64,${base64}`;
    await decodable(dataUrl);
    return current() ? {slot,dataUrl,name:file.name,width:info.width,height:info.height} : null;
  }
  const decodable = source => typeof globalThis.Image !== 'function' ? Promise.resolve() : new Promise((resolve,reject) => {
    const image = new globalThis.Image();
    image.onload = () => resolve();
    image.onerror = () => reject(new Error('当前浏览器无法显示这张图片，请换成 PNG 或 JPEG。'));
    image.src = source;
  });
  function bind(form, topic) {
    const images = new Map((topic?.workshopImages || []).filter(safeImage).map(image => [image.slot,{id:image.id,slot:image.slot,url:image.url,name:image.name}]));
    const boundDraft = {images,errors:new Map(),pending:new Set(),versions:new Map(),archive:safeArchive(topic?.workshopArchive) ? {...topic.workshopArchive} : null,archiveVersion:0,archivePending:false,archiveError:'',archiveEnabled:form.elements.kind.value === 'workshop' && form.elements.workshopCategory?.value === 'website-theme'};
    drafts.set(form,boundDraft);
    form.closest?.('dialog')?.addEventListener('close',() => { if (drafts.get(form) === boundDraft) removeArchive(form); },{once:true});
    form.addEventListener('change',event => {
      if (event.target.matches?.('[data-workshop-file]')) void choose(form,event.target);
      else if (event.target.matches?.('[data-workshop-archive-file]')) void chooseArchive(form,event.target);
    });
    form.addEventListener('click',event => {
      if (event.target.closest?.('[data-workshop-archive-remove]')?.dataset?.workshopArchiveRemove !== undefined) { removeArchive(form); return; }
      if (event.target.closest?.('[data-workshop-browse-draft]')?.dataset?.workshopBrowseDraft !== undefined) {
        const draft = drafts.get(form);
        if (form.elements.kind.value === 'workshop' && form.elements.workshopCategory.value === 'skin-effect' && !draft.pending.size) {
          globalThis.ZooWorkshopBrowser?.open([...draft.images.values()],{title:form.elements.title?.value.trim() || '投稿实景预览'});
        }
        return;
      }
      const button = event.target.closest?.('[data-workshop-remove]');
      if (!button) return;
      const slot = button.dataset.workshopRemove, draft = drafts.get(form);
      draft.versions.set(slot,(draft.versions.get(slot) || 0) + 1); draft.pending.delete(slot); draft.images.delete(slot); draft.errors.delete(slot);
      const input = form.querySelector(`[data-workshop-file="${slot}"]`); if (input) input.value = '';
      draw(form,slot);
    });
    for (const slot of slots) draw(form,slot.id);
    drawArchive(form);
    globalThis.ZooWorkshopBrowser?.examples(form);
  }
  function sync(form) {
    const workshop = form.elements.kind.value === 'workshop', category = form.elements.workshopCategory?.value || 'website-theme';
    const controls = form.querySelector('[data-workshop-field]'); if (controls) controls.hidden = !workshop;
    const uploads = form.querySelector('[data-workshop-images]'); if (uploads) uploads.hidden = !workshop || category !== 'skin-effect';
    const archiveEnabled = workshop && category === 'website-theme';
    const archive = form.querySelector('[data-workshop-archive]'); if (archive) archive.hidden = !archiveEnabled;
    const archiveInput = form.querySelector('[data-workshop-archive-file]'); if (archiveInput) archiveInput.disabled = !archiveEnabled;
    const draft = drafts.get(form);
    if (draft) { if (draft.archiveEnabled && !archiveEnabled) removeArchive(form); draft.archiveEnabled = archiveEnabled; }
    for (const input of form.querySelectorAll?.('[name="workshopCategory"]') || []) { input.disabled = !workshop; input.required = workshop; }
    for (const input of form.querySelectorAll?.('[data-workshop-file]') || []) input.disabled = !workshop || category !== 'skin-effect';
    const label = form.querySelector('[data-general-body-field] .field-label');
    if (label) label.textContent = workshop ? '创意描述（必填）' : '正文';
  }
  function payload(form) {
    if (form.elements.kind.value !== 'workshop') return {};
    const category = form.elements.workshopCategory?.value;
    if (!Object.hasOwn(categories,category)) throw new Error('请选择创意工坊分类。');
    if (!form.elements.body.value.trim()) throw new Error('请填写创意描述。');
    const draft = drafts.get(form);
    if (category === 'skin-effect' && draft?.pending.size) throw new Error('图片正在读取，请稍候再提交。');
    if (category === 'skin-effect' && draft?.errors.size) throw new Error('请先处理图片错误，或移除该图片。');
    if (category === 'website-theme' && draft?.archivePending) throw new Error('ZIP 正在读取，请稍候再提交。');
    if (category === 'website-theme' && draft?.archiveError) throw new Error('请先处理 ZIP 错误，或移除该文件。');
    return {workshopCategory:category,workshopImages:category === 'skin-effect' ? [...(draft?.images.values() || [])].map(image => image.dataUrl
      ? {slot:image.slot,dataUrl:image.dataUrl,name:image.name} : {slot:image.slot,id:image.id}) : [],...(category === 'website-theme' ? {workshopArchive:draft?.archive?.dataUrl
        ? {name:draft.archive.name,dataUrl:draft.archive.dataUrl} : draft?.archive ? {id:draft.archive.id} : null} : {})};
  }
  function gallery(topic) {
    if (topic.kind !== 'workshop') return '';
    if (topic.workshopCategory === 'website-theme' && safeArchive(topic.workshopArchive)) {
      const archive = topic.workshopArchive;
      return `<section class="workshop-gallery workshop-archive-download" aria-label="网站主题附件"><header><h2>网站主题附件</h2></header><a class="button outline workshop-archive-link" href="${esc(archive.url)}" download="${esc(archive.name)}">下载 ZIP</a><p class="field-help">${esc(archive.name)} · ${archiveSize(archive.size)}</p></section>`;
    }
    const images = (topic.workshopImages || []).filter(safeImage);
    if (!images.length && topic.workshopCategory !== 'skin-effect') return '';
    return `<section class="workshop-gallery" aria-label="同系列皮肤创意"><header><h2>同一系列 · ${images.length} 张画面</h2>${browseButton(topic)}</header>${images.length ? `<div>${images.map(image => `<figure><a href="${esc(image.url)}" target="_blank" rel="noopener" aria-label="查看${esc(slots.find(slot => slot.id === image.slot).label)}原图"><img src="${esc(image.url)}" alt="${esc(slots.find(slot => slot.id === image.slot).label)} · ${esc(topic.title)}" loading="lazy"></a><figcaption>${esc(slots.find(slot => slot.id === image.slot).label)}${Number.isSafeInteger(image.width) && Number.isSafeInteger(image.height) ? ` · ${image.width} × ${image.height}` : ''}</figcaption></figure>`).join('')}</div>` : '<p class="field-help">尚未上传图片，预览时展示页面原样。</p>'}</section>`;
  }
  function browseButton(topic) {
    return topic.kind === 'workshop' && topic.workshopCategory === 'skin-effect'
      ? `<button class="button outline small" type="button" data-workshop-browse="${esc(topic.id)}" aria-label="预览${esc(topic.title)}的皮肤效果">预览</button>` : '';
  }
  function browse(topic) {
    if (topic?.kind !== 'workshop' || topic.workshopCategory !== 'skin-effect' || !globalThis.ZooWorkshopBrowser?.open) return false;
    globalThis.ZooWorkshopBrowser.open((topic.workshopImages || []).filter(safeImage),{title:topic.title});
    return true;
  }
  globalThis.ZooDiscussionWorkshop = Object.freeze({categories,slots,fields,attachments,bind,sync,payload,gallery,browseButton,browse});
})();
