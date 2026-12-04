const state = {
  games: [],
  categories: [],
  selectedGame: null,
  selectedVariant: null,
  notifications: [],
  trackedOrderId: null,
  trackedOrderStatus: null,
  orderPollTimer: null,
  catalogRefreshTimer: null,
  catalogRefreshInFlight: false,
  catalogSnapshot: '',
  adminOrders: [],
  adminGames: [],
  paymentMethods: [],
  siteContent: {},
  siteSettings: {},
  customerAccount: null,
  customerAuthConfig: null,
  heroBannerIndex: 0,
  heroBannerTimer: null,
  heroBannerUrls: [],
  customerPushSubscription: null,
  adminPushToken: '',
  registeredAdminPushToken: ''
};

const API_BASE = '/api';
const CUSTOMER_SESSION_KEY = 'customerAuthSession';
const CUSTOMER_PUSH_KEY = 'customerPushSubscription';

function decodeVapidPublicKey(value) {
  const padded = `${value}${'='.repeat((4 - value.length % 4) % 4)}`;
  const raw = atob(padded.replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(raw, (character) => character.charCodeAt(0));
}

function updateCustomerPushButton() {
  const button = document.getElementById('customer-push-button');
  if (!button) return;
  const subscription = localStorage.getItem(CUSTOMER_PUSH_KEY);
  button.textContent = subscription ? 'Matikan notifikasi status' : 'Aktifkan notifikasi status pesanan';
}

async function setupCustomerPush() {
  const button = document.getElementById('customer-push-button');
  const feedback = document.getElementById('customer-push-feedback');
  if (!button || !feedback) return;
  button.addEventListener('click', async () => {
    button.disabled = true;
    feedback.hidden = true;
    try {
      if (localStorage.getItem(CUSTOMER_PUSH_KEY)) {
        const registration = await navigator.serviceWorker.getRegistration('/');
        const subscription = await registration?.pushManager.getSubscription();
        if (subscription) await subscription.unsubscribe();
        localStorage.removeItem(CUSTOMER_PUSH_KEY);
        state.customerPushSubscription = null;
        feedback.textContent = 'Notifikasi status pesanan dimatikan di perangkat ini.';
        feedback.classList.add('success');
        feedback.hidden = false;
        updateCustomerPushButton();
        return;
      }
      if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) {
        throw new Error('Browser ini belum mendukung push. Di iPhone, buka situs dari ikon layar utama setelah menambahkannya ke Home Screen.');
      }
      const permission = await Notification.requestPermission();
      if (permission !== 'granted') throw new Error('Izin notifikasi belum diberikan. Aktifkan izin situs ini pada pengaturan browser.');
      const config = await fetchJson(`${API_BASE}/push/config`);
      const registration = await navigator.serviceWorker.register('/sw.js');
      let subscription = await registration.pushManager.getSubscription();
      if (!subscription) {
        subscription = await registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: decodeVapidPublicKey(config.vapidPublicKey)
        });
      }
      state.customerPushSubscription = subscription.toJSON();
      localStorage.setItem(CUSTOMER_PUSH_KEY, JSON.stringify(state.customerPushSubscription));
      feedback.textContent = 'Izin notifikasi aktif. Setelah pesanan dibuat, pembaruan status akan dikirim ke perangkat ini.';
      feedback.classList.add('success');
      feedback.hidden = false;
      updateCustomerPushButton();
    } catch (error) {
      feedback.textContent = getErrorMessage(error, 'Gagal mengaktifkan notifikasi.');
      feedback.classList.remove('success');
      feedback.hidden = false;
    } finally {
      button.disabled = false;
    }
  });
  updateCustomerPushButton();
}

function getSavedCustomerPushSubscription() {
  try {
    return state.customerPushSubscription
      || JSON.parse(localStorage.getItem(CUSTOMER_PUSH_KEY) || 'null');
  } catch (error) {
    console.error('Saved customer push subscription is invalid:', error);
    localStorage.removeItem(CUSTOMER_PUSH_KEY);
    state.customerPushSubscription = null;
    return null;
  }
}

async function registerAdminPushToken(token = state.adminPushToken) {
  if (!token || !localStorage.getItem('adminSessionToken') || state.registeredAdminPushToken === token) return;
  try {
    const result = await fetchJson(`${API_BASE}/admin/push/devices`, {
      method: 'POST',
      body: JSON.stringify({ token, deviceName: 'KRIS DIAMOND SHOP Admin Android' })
    });
    state.registeredAdminPushToken = token;
    if (window.krisAdminAndroid === true) {
      const feedback = document.getElementById('admin-push-feedback');
      if (feedback) {
        feedback.textContent = result.message;
        feedback.classList.add('success');
        feedback.hidden = false;
      }
    }
  } catch (error) {
    console.error('Admin push registration failed:', error);
    if (window.krisAdminAndroid === true) {
      const feedback = document.getElementById('admin-push-feedback');
      if (feedback) {
        feedback.textContent = getErrorMessage(error, 'Notifikasi order belum tersambung. Periksa konfigurasi Firebase.');
        feedback.classList.remove('success');
        feedback.hidden = false;
      }
    }
  }
}

window.onKrisAdminFcmToken = (token) => {
  state.adminPushToken = String(token || '');
  registerAdminPushToken(state.adminPushToken);
};

window.onKrisAdminAppReady = () => {
  const feedback = document.getElementById('admin-push-feedback');
  if (feedback && !state.adminPushToken) {
    feedback.textContent = window.krisAdminNotificationsDenied
      ? 'Izinkan notifikasi untuk aplikasi KRIS DIAMOND Admin di pengaturan Android.'
      : window.krisAdminFcmUnavailable
        ? 'Notifikasi order Android belum tersambung. Lengkapi konfigurasi Firebase untuk aplikasi dan server.'
        : 'Aplikasi admin aktif. Login untuk menyambungkan notifikasi order.';
    feedback.classList.remove('success');
    feedback.hidden = false;
  }
};

window.onKrisAdminFcmUnavailable = () => {
  window.krisAdminFcmUnavailable = true;
  window.onKrisAdminAppReady();
};

window.onKrisAdminNotificationPermissionRequired = () => {
  window.krisAdminNotificationsDenied = true;
  window.onKrisAdminAppReady();
};

async function getCustomerAuthConfig() {
  if (state.customerAuthConfig) return state.customerAuthConfig;
  state.customerAuthConfig = await fetchJson(`${API_BASE}/customer-auth/config`);
  return state.customerAuthConfig;
}

async function customerAuthRequest(path, body, method = 'POST') {
  const config = await getCustomerAuthConfig();
  const response = await fetch(`${config.supabaseUrl}/auth/v1/${path}`, {
    method,
    headers: {
      apikey: config.anonKey,
      'Content-Type': 'application/json'
    },
    body: body ? JSON.stringify(body) : undefined
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(payload.msg || payload.message || payload.error_description || 'Permintaan akun gagal.');
  return payload;
}

function saveCustomerSession(session) {
  const expiresAt = session.expires_at || Math.floor(Date.now() / 1000) + Number(session.expires_in || 3600);
  localStorage.setItem(CUSTOMER_SESSION_KEY, JSON.stringify({
    access_token: session.access_token,
    refresh_token: session.refresh_token,
    expires_at: expiresAt
  }));
}

async function refreshCustomerSession(session) {
  if (!session?.refresh_token) return null;
  try {
    const refreshed = await customerAuthRequest('token?grant_type=refresh_token', { refresh_token: session.refresh_token });
    saveCustomerSession(refreshed);
    return refreshed;
  } catch {
    localStorage.removeItem(CUSTOMER_SESSION_KEY);
    return null;
  }
}

async function initializeCustomerAccount() {
  const hash = new URLSearchParams(window.location.hash.slice(1));
  const accessToken = hash.get('access_token');
  const refreshToken = hash.get('refresh_token');
  if (accessToken && refreshToken) {
    saveCustomerSession({
      access_token: accessToken,
      refresh_token: refreshToken,
      expires_in: hash.get('expires_in')
    });
    history.replaceState(null, '', `${window.location.pathname}${window.location.search}`);
  }
  try {
    const config = await getCustomerAuthConfig();
    let session = JSON.parse(localStorage.getItem(CUSTOMER_SESSION_KEY) || 'null');
    if (!session?.access_token) return updateCustomerAccountUI();
    if (Number(session.expires_at || 0) <= Math.floor(Date.now() / 1000) + 60) {
      session = await refreshCustomerSession(session);
      if (!session) return updateCustomerAccountUI();
    }
    let response = await fetch(`${config.supabaseUrl}/auth/v1/user`, {
      headers: { apikey: config.anonKey, Authorization: `Bearer ${session.access_token}` }
    });
    if (response.status === 401) {
      session = await refreshCustomerSession(session);
      if (!session) return updateCustomerAccountUI();
      response = await fetch(`${config.supabaseUrl}/auth/v1/user`, {
        headers: { apikey: config.anonKey, Authorization: `Bearer ${session.access_token}` }
      });
    }
    if (!response.ok) {
      localStorage.removeItem(CUSTOMER_SESSION_KEY);
      state.customerAccount = null;
    } else {
      state.customerAccount = await response.json();
    }
  } catch (error) {
    console.error('Customer account initialization failed:', error);
  }
  updateCustomerAccountUI();
}

function updateCustomerAccountUI() {
  const button = document.getElementById('customer-account-button');
  if (button) button.textContent = state.customerAccount?.email || 'Login';
  const email = document.getElementById('customer-email');
  if (email && state.customerAccount?.email) {
    email.value = state.customerAccount.email;
    email.readOnly = true;
  } else if (email) {
    email.readOnly = false;
  }
  loadPublicVouchers();
}

function setupCustomerAccountUI() {
  const dialog = document.getElementById('customer-auth-dialog');
  const form = document.getElementById('customer-auth-form');
  const accountButton = document.getElementById('customer-account-button');
  const switchButton = document.getElementById('customer-auth-switch');
  const nameLabel = document.getElementById('customer-name-label');
  const nameInput = document.getElementById('customer-auth-name');
  const title = document.getElementById('customer-auth-title');
  const description = document.getElementById('customer-auth-description');
  const submit = document.getElementById('customer-auth-submit');
  const feedback = document.getElementById('customer-auth-feedback');
  let registering = false;
  const setMode = (isRegistering) => {
    registering = isRegistering;
    title.textContent = registering ? 'Buat akun pelanggan' : 'Masuk ke akun';
    description.textContent = registering
      ? 'Daftar dengan email aktif. Kami akan mengirim tautan verifikasi sebelum akun dapat digunakan.'
      : 'Masuk untuk melihat voucher khusus akun dan menggunakannya satu kali.';
    submit.textContent = registering ? 'Daftar' : 'Masuk';
    switchButton.textContent = registering ? 'Sudah punya akun? Masuk' : 'Belum punya akun? Daftar';
    nameLabel.hidden = !registering;
    nameInput.required = registering;
    document.getElementById('customer-auth-password').autocomplete = registering ? 'new-password' : 'current-password';
  };
  accountButton?.addEventListener('click', () => {
    if (state.customerAccount) {
      if (confirm(`Keluar dari akun ${state.customerAccount.email}?`)) {
        localStorage.removeItem(CUSTOMER_SESSION_KEY);
        state.customerAccount = null;
        updateCustomerAccountUI();
      }
      return;
    }
    setMode(false);
    feedback.hidden = true;
    dialog?.showModal();
  });
  document.getElementById('customer-auth-close')?.addEventListener('click', () => dialog?.close());
  switchButton?.addEventListener('click', () => {
    setMode(!registering);
    feedback.hidden = true;
    feedback.classList.remove('success');
  });
  form?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const button = document.getElementById('customer-auth-submit');
    button.disabled = true;
    feedback.hidden = true;
    try {
      const emailValue = document.getElementById('customer-auth-email').value.trim().toLowerCase();
      const password = document.getElementById('customer-auth-password').value;
      if (registering) {
        const result = await customerAuthRequest(
          `signup?redirect_to=${encodeURIComponent(`${window.location.origin}/`)}`,
          { email: emailValue, password, data: { full_name: nameInput.value.trim() } }
        );
        if (result.access_token && result.user?.email_confirmed_at) {
          saveCustomerSession(result);
          state.customerAccount = result.user;
          updateCustomerAccountUI();
          dialog.close();
        } else {
          feedback.textContent = 'Pendaftaran berhasil. Buka email verifikasi dari Supabase untuk mengaktifkan akun.';
          feedback.classList.add('success');
          feedback.hidden = false;
        }
      } else {
        const result = await customerAuthRequest('token?grant_type=password', { email: emailValue, password });
        if (!result.user?.email_confirmed_at) throw new Error('Verifikasi email terlebih dahulu sebelum login.');
        saveCustomerSession(result);
        state.customerAccount = result.user;
        updateCustomerAccountUI();
        dialog.close();
      }
    } catch (error) {
      feedback.textContent = getErrorMessage(error, 'Tidak dapat memproses akun.');
      feedback.classList.remove('success');
      feedback.hidden = false;
    } finally {
      button.disabled = false;
    }
  });
  setMode(false);
  initializeCustomerAccount();
}

function formatRupiah(value) {
  return new Intl.NumberFormat('id-ID', {
    style: 'currency',
    currency: 'IDR',
    maximumFractionDigits: 0
  }).format(Number(value || 0));
}

async function loadPublicPaymentMethods() {
  const select = document.getElementById('payment-method');
  if (!select) return;
  try {
    const result = await fetchJson(`${API_BASE}/payment-methods`);
    state.paymentMethods = result.items || [];
    select.innerHTML = state.paymentMethods.length
      ? state.paymentMethods.map((method, index) => `<option value="${escapeHtml(method.name)}" ${index === 0 ? 'selected' : ''}>${escapeHtml(method.name)}</option>`).join('')
      : '<option value="">Metode pembayaran belum tersedia</option>';
    renderPaymentMethodPreview();
  } catch (error) {
    select.innerHTML = '<option value="">Metode pembayaran gagal dimuat</option>';
    console.error('Payment methods load error:', error);
  }
}

function renderPaymentMethodPreview() {
  const select = document.getElementById('payment-method');
  const container = document.getElementById('payment-method-preview');
  if (!select || !container) return;
  const method = state.paymentMethods.find((item) => item.name === select.value);
  if (!method) {
    container.hidden = true;
    container.innerHTML = '';
    return;
  }
  const image = method.image_url
    ? `<img src="${escapeHtml(method.image_url)}" alt="QR ${escapeHtml(method.name)}" loading="lazy" />`
    : '';
  container.innerHTML = `${image}${method.instructions ? `<p><strong>Nomor / detail pembayaran:</strong><br />${escapeHtml(method.instructions)}</p>` : ''}`;
  container.hidden = !image && !method.instructions;
}

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (character) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  })[character]);
}

function getErrorMessage(error, fallback) {
  return error instanceof Error && error.message ? error.message : fallback;
}

function getVisibleTextKey(value) {
  return String(value || '').trim();
}

function applySiteContentToNode(node) {
  if (node.nodeType === Node.TEXT_NODE) {
    state.appliedContentTextNodes ||= new WeakSet();
    if (state.appliedContentTextNodes.has(node)) return;
    state.appliedContentTextNodes.add(node);
    const source = getVisibleTextKey(node.nodeValue);
    const replacement = state.siteContent[source];
    if (replacement !== undefined && source) {
      const leading = node.nodeValue.match(/^\s*/)?.[0] || '';
      const trailing = node.nodeValue.match(/\s*$/)?.[0] || '';
      node.nodeValue = `${leading}${replacement}${trailing}`;
    }
    return;
  }

  if (node.nodeType !== Node.ELEMENT_NODE) return;
  state.appliedContentAttributes ||= new WeakMap();
  let appliedAttributes = state.appliedContentAttributes.get(node);
  if (!appliedAttributes) {
    appliedAttributes = new Set();
    state.appliedContentAttributes.set(node, appliedAttributes);
  }
  ['placeholder', 'title', 'aria-label', 'alt'].forEach((attribute) => {
    if (appliedAttributes.has(attribute)) return;
    appliedAttributes.add(attribute);
    const source = getVisibleTextKey(node.getAttribute(attribute));
    if (source && state.siteContent[source] !== undefined) {
      node.setAttribute(attribute, state.siteContent[source]);
    }
  });
  if (node.matches('script,style,noscript')) return;
  node.childNodes.forEach(applySiteContentToNode);
}

function applySiteContentToMetadata(page) {
  const title = getVisibleTextKey(page.title);
  if (title && state.siteContent[title] !== undefined) page.title = state.siteContent[title];
  const description = page.querySelector('meta[name="description"]');
  const source = getVisibleTextKey(description?.content);
  if (description && source && state.siteContent[source] !== undefined) {
    description.content = state.siteContent[source];
  }
}

function applySiteSettings(settings) {
  state.siteSettings = { admin_fee: '1500', ...(settings || {}) };
  applyHeroBanners(state.siteSettings);
  const aboutBanner = document.getElementById('about-banner-image');
  if (aboutBanner) aboutBanner.src = state.siteSettings.about_banner_url || aboutBanner.dataset.defaultSrc || aboutBanner.src;
  document.querySelectorAll('.brand-mark').forEach((mark) => {
    mark.classList.toggle('has-custom-logo', Boolean(state.siteSettings.brand_logo_url));
    mark.innerHTML = state.siteSettings.brand_logo_url
      ? `<img class="brand-logo-image" src="${escapeHtml(state.siteSettings.brand_logo_url)}" alt="Logo KRIS DIAMOND SHOP" />`
      : 'K';
  });
  let contacts = [];
  try {
    contacts = JSON.parse(state.siteSettings.contact_links || '[]');
  } catch (error) {
    console.error('Contact links setting is invalid:', error);
  }
  renderPublicContacts(Array.isArray(contacts) ? contacts : []);
  const transactionMaintenance = state.siteSettings.maintenance_mode === 'transactions';
  const maintenanceBanner = document.getElementById('transaction-maintenance-banner');
  if (maintenanceBanner) {
    maintenanceBanner.textContent = state.siteSettings.maintenance_message
      || 'Transaksi dan top up sedang dihentikan sementara. Silakan coba kembali nanti.';
    maintenanceBanner.hidden = !transactionMaintenance;
  }
  const checkoutForm = document.getElementById('checkout-form');
  if (checkoutForm) {
    checkoutForm.querySelectorAll('input,select,textarea,button').forEach((control) => {
      control.disabled = transactionMaintenance;
    });
  }
  updateCheckoutSummary();
}

function getContactHref(contact) {
  const value = String(contact.value || '').trim();
  if (contact.type === 'whatsapp') return `https://wa.me/${value.replace(/\D/g, '')}`;
  if (contact.type === 'email') return `mailto:${value}`;
  if (contact.type === 'instagram') return `https://instagram.com/${encodeURIComponent(value.replace(/^@+/, ''))}`;
  return '#';
}

function getContactIcon(type) {
  return ({ whatsapp: '◉', email: '✉', instagram: '◎' })[type] || '↗';
}

function getContactDisplayValue(contact) {
  if (contact.type === 'whatsapp') return `+${String(contact.value || '').replace(/\D/g, '')}`;
  if (contact.type === 'instagram') return `@${String(contact.value || '').replace(/^@+/, '')}`;
  return String(contact.value || '');
}

function renderPublicContacts(contacts) {
  const contactContainer = document.getElementById('public-contact-links');
  if (contactContainer) {
    contactContainer.innerHTML = contacts.map((contact) => `
      <a class="contact-channel" href="${escapeHtml(getContactHref(contact))}" ${contact.type === 'email' ? '' : 'target="_blank" rel="noopener noreferrer"'}>
        <span>${getContactIcon(contact.type)}</span><div><small>${escapeHtml(contact.label)}</small><strong>${escapeHtml(getContactDisplayValue(contact))}</strong></div>
      </a>
    `).join('') || '<p class="muted-copy">Informasi kontak belum tersedia.</p>';
  }
  const footerContacts = document.getElementById('footer-contact-links');
  if (footerContacts) {
    footerContacts.innerHTML = contacts.map((contact) => `
      <a href="${escapeHtml(getContactHref(contact))}" ${contact.type === 'email' ? '' : 'target="_blank" rel="noopener noreferrer"'}>${escapeHtml(contact.label)} ↗</a>
    `).join('');
  }
}

async function loadSiteContentOverrides() {
  try {
    const [content, settings] = await Promise.all([
      fetchJson(`${API_BASE}/site-content`),
      fetchJson(`${API_BASE}/site-settings`)
    ]);
    state.siteContent = content.items || {};
    applySiteSettings(settings.items || {});
    applySiteContentToMetadata(document);
    applySiteContentToNode(document.body);
    if (!state.siteContentObserver) {
      state.siteContentObserver = new MutationObserver((mutations) => {
        mutations.forEach((mutation) => {
          if (mutation.type === 'characterData') applySiteContentToNode(mutation.target);
          mutation.addedNodes?.forEach(applySiteContentToNode);
        });
      });
      state.siteContentObserver.observe(document.body, { childList: true, characterData: true, subtree: true });
    }
  } catch (error) {
    console.error('Site content load error:', error);
  }
}

function slugify(value) {
  return String(value || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

async function fetchJson(url, options = {}) {
  const headers = { ...options.headers };
  if (!(options.body instanceof FormData) && !headers['Content-Type']) {
    headers['Content-Type'] = 'application/json';
  }
  if (url.includes('/api/admin/')) {
    const token = localStorage.getItem('adminSessionToken');
    if (token) headers.Authorization = `Bearer ${token}`;
  }
  if (!url.includes('/api/admin/')
    && ['/api/orders', '/api/vouchers/validate', '/api/public-vouchers'].some((path) => url.includes(path))) {
    try {
      const session = JSON.parse(localStorage.getItem(CUSTOMER_SESSION_KEY) || 'null');
      if (session?.access_token) headers.Authorization = `Bearer ${session.access_token}`;
    } catch (error) {
      console.error('Customer account session is invalid:', error);
      localStorage.removeItem(CUSTOMER_SESSION_KEY);
    }
  }
  const response = await fetch(url, {
    ...options,
    headers
  });

  const renewedAdminToken = response.headers.get('X-Admin-Session-Token');
  if (renewedAdminToken && url.includes('/api/admin/') && localStorage.getItem('adminSessionToken')) {
    localStorage.setItem('adminSessionToken', renewedAdminToken);
  }

  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    if (response.status === 401 && url.includes('/api/admin/') && !url.endsWith('/api/admin/login')) {
      localStorage.removeItem('adminSessionToken');
      localStorage.removeItem('adminUsername');
    }
    throw new Error(payload.message || 'Request failed');
  }
  return payload;
}

async function uploadImageFile(file) {
  if (!file) return '';
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
    throw new Error('Pilih gambar JPG, PNG, atau WEBP.');
  }
  if (file.size > 15 * 1024 * 1024) {
    throw new Error('Ukuran gambar maksimal 15 MB.');
  }
  const { item } = await fetchJson(`${API_BASE}/admin/gallery/upload-url`, {
    method: 'POST',
    body: JSON.stringify({ contentType: file.type, size: file.size })
  });
  const uploadResponse = await fetch(item.signedUrl, {
    method: 'PUT',
    headers: {
      'content-type': file.type,
      'x-upsert': 'false'
    },
    body: file
  });
  if (!uploadResponse.ok) {
    let message = 'Gagal mengunggah gambar ke penyimpanan.';
    const responseText = await uploadResponse.text();
    try {
      const error = JSON.parse(responseText);
      message = error.message || error.error || message;
    } catch {
      if (responseText) message = responseText;
    }
    throw new Error(message);
  }
  return item.url;
}

function getPageMode() {
  return window.location.pathname.includes('/admin') ? 'admin' : 'home';
}

function getHeroBannerUrls(settings) {
  try {
    const urls = JSON.parse(settings.hero_banner_urls || '[]');
    if (Array.isArray(urls)) return urls.filter((url) => typeof url === 'string' && url.trim());
  } catch (error) {
    console.error('Hero banner settings are invalid:', error);
  }
  return settings.hero_banner_url ? [settings.hero_banner_url] : [];
}

function showHeroBanner(index) {
  const image = document.getElementById('hero-banner-image');
  if (!image || !state.heroBannerUrls.length) return;
  state.heroBannerIndex = (index + state.heroBannerUrls.length) % state.heroBannerUrls.length;
  image.src = state.heroBannerUrls[state.heroBannerIndex];
  image.classList.remove('banner-change');
  void image.offsetWidth;
  image.classList.add('banner-change');
  const dots = document.getElementById('hero-banner-dots');
  dots?.querySelectorAll('button').forEach((button, buttonIndex) => {
    button.classList.toggle('active', buttonIndex === state.heroBannerIndex);
    button.setAttribute('aria-current', buttonIndex === state.heroBannerIndex ? 'true' : 'false');
  });
}

function applyHeroBanners(settings) {
  const urls = getHeroBannerUrls(settings);
  const changed = urls.join('\n') !== state.heroBannerUrls.join('\n');
  state.heroBannerUrls = urls;
  const image = document.getElementById('hero-banner-image');
  const controls = document.getElementById('hero-carousel-controls');
  const dots = document.getElementById('hero-banner-dots');
  if (!urls.length) {
    window.clearInterval(state.heroBannerTimer);
    state.heroBannerTimer = null;
    if (controls) controls.hidden = true;
    dots?.replaceChildren();
    if (image?.dataset.defaultSrc && state.heroBannerUrls.length === 0) image.src = image.dataset.defaultSrc;
    return;
  }
  if (changed) {
    state.heroBannerIndex = 0;
    if (dots) {
      dots.replaceChildren(...urls.map((_, index) => {
        const button = document.createElement('button');
        button.type = 'button';
        button.setAttribute('aria-label', `Tampilkan banner ${index + 1}`);
        button.addEventListener('click', () => showHeroBanner(index));
        return button;
      }));
    }
  }
  if (controls) controls.hidden = urls.length < 2;
  showHeroBanner(state.heroBannerIndex);
  window.clearInterval(state.heroBannerTimer);
  state.heroBannerTimer = null;
  if (image && urls.length > 1 && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    state.heroBannerTimer = window.setInterval(() => showHeroBanner(state.heroBannerIndex + 1), 5000);
  }
}

async function loadPublicVouchers() {
  const promoList = document.getElementById('public-voucher-list');
  if (!promoList) return;
  const promoSection = document.getElementById('promo');
  const sidebarPromo = document.getElementById('sidebar-public-promo');
  const heroPromo = document.getElementById('hero-public-promo');
  try {
    const result = await fetchJson(`${API_BASE}/public-vouchers`);
    const vouchers = (result.items || []).filter((voucher) => voucher.available);
    promoSection.hidden = false;
    if (!vouchers.length) {
      if (sidebarPromo) sidebarPromo.hidden = true;
      if (heroPromo) heroPromo.hidden = true;
      promoList.innerHTML = '<p class="public-voucher-empty">Belum ada voucher aktif saat ini. Cek kembali nanti untuk promo terbaru.</p>';
      return;
    }
    promoList.innerHTML = vouchers.map((voucher) => `
      <article class="public-voucher-item">
        <span>Gunakan kode <strong class="public-voucher-code">${escapeHtml(voucher.code)}</strong> untuk diskon
          <strong>${voucher.discount_type === 'percent' ? `${Number(voucher.discount_value)}%` : formatRupiah(voucher.discount_value)}</strong>.</span>
        ${voucher.available ? '' : `<small>${escapeHtml(voucher.status_message || 'Voucher belum tersedia.')}</small>`}
      </article>
    `).join('');
    if (sidebarPromo) {
      sidebarPromo.hidden = false;
      const firstVoucher = vouchers[0];
      document.getElementById('sidebar-public-voucher').textContent =
        `Gunakan kode ${firstVoucher.code} untuk diskon ${firstVoucher.discount_type === 'percent' ? `${Number(firstVoucher.discount_value)}%` : formatRupiah(firstVoucher.discount_value)}.`;
    }
    if (heroPromo) {
      heroPromo.hidden = false;
      document.getElementById('hero-public-voucher').textContent = vouchers[0].code;
    }
  } catch (error) {
    console.error('Public voucher load failed:', error);
    promoSection.hidden = false;
    promoList.innerHTML = '<p class="public-voucher-empty">Promo belum dapat dimuat. Silakan coba kembali nanti.</p>';
    if (sidebarPromo) sidebarPromo.hidden = true;
    if (heroPromo) heroPromo.hidden = true;
  }
}

async function loadGames({ silent = false } = {}) {
  if (state.catalogRefreshInFlight) return;
  state.catalogRefreshInFlight = true;
  try {
    const pageSize = 50;
    const firstPage = await fetchJson(`${API_BASE}/games?sort=featured&limit=${pageSize}&page=1`);
    const totalPages = Math.ceil(Number(firstPage.total || 0) / Number(firstPage.limit || pageSize));
    const remainingPages = await Promise.all(
      Array.from({ length: Math.max(totalPages - 1, 0) }, (_, index) =>
        fetchJson(`${API_BASE}/games?sort=featured&limit=${pageSize}&page=${index + 2}`)
      )
    );
    const games = [firstPage, ...remainingPages].flatMap((page) => page.items || []);
    const categories = firstPage.categories || [];
    const snapshot = JSON.stringify({ games, categories });
    if (snapshot === state.catalogSnapshot) return;

    const previousGameId = state.selectedGame?.id;
    const previousVariantKey = state.selectedVariant?.key;
    state.catalogSnapshot = snapshot;
    state.games = games;
    state.categories = categories;
    renderPopularGames();
    renderCatalog();
    populateCategoryFilter();
    const count = document.getElementById('catalog-count');
    const variantCount = games.reduce((total, game) => total + (game.variants || []).length, 0);
    if (count) count.textContent = `${variantCount} nominal tersedia`;

    const selectedGame = games.find((game) => game.id === previousGameId);
    if (selectedGame) {
      selectGame(selectedGame, previousVariantKey);
    } else if (games.length > 0) {
      selectGame(games[0]);
    } else {
      state.selectedGame = null;
      state.selectedVariant = null;
      const selectedProduct = document.getElementById('selected-product');
      if (selectedProduct) selectedProduct.innerHTML = '<div class="empty-state">Belum ada produk yang tersedia saat ini.</div>';
      const checkoutGameId = document.getElementById('checkout-game-id');
      const checkoutVariantKey = document.getElementById('checkout-variant-key');
      if (checkoutGameId) checkoutGameId.value = '';
      if (checkoutVariantKey) checkoutVariantKey.value = '';
      updateCheckoutSummary();
    }
    const submitButton = document.querySelector('#checkout-form button[type="submit"]');
    if (submitButton) submitButton.disabled = games.length === 0;
  } catch (error) {
    console.error('Failed to load games:', error);
    if (silent && state.games.length) return;
    const container = document.getElementById('product-grid');
    const message = getErrorMessage(error, 'Katalog sedang tidak tersedia.');
    if (container) container.innerHTML = `<div class="empty-state">${escapeHtml(message)}</div>`;
    const popular = document.getElementById('popular-games');
    if (popular) popular.innerHTML = `<div class="empty-state">${escapeHtml(message)}</div>`;
    const count = document.getElementById('catalog-count');
    if (count) count.textContent = 'Katalog tidak tersedia';
  } finally {
    state.catalogRefreshInFlight = false;
  }
}

function setupCatalogAutoRefresh() {
  const refresh = () => {
    if (!document.hidden) loadGames({ silent: true });
  };
  window.clearInterval(state.catalogRefreshTimer);
  state.catalogRefreshTimer = window.setInterval(refresh, 30000);
  document.addEventListener('visibilitychange', refresh);
  window.addEventListener('focus', refresh);
}

function populateCategoryFilter() {
  const filter = document.getElementById('category-filter');
  if (!filter) return;

  const currentValue = filter.value;
  filter.innerHTML = '<option value="all">Semua kategori</option>';
  state.categories.forEach((category) => {
    const option = document.createElement('option');
    option.value = category;
    option.textContent = category;
    if (category === currentValue) option.selected = true;
    filter.appendChild(option);
  });

  const categoryList = document.getElementById('category-list');
  if (categoryList) {
    categoryList.innerHTML = `
      <button class="category-button ${currentValue === 'all' ? 'active' : ''}" type="button" data-category="all"><span>✦</span> Semua game</button>
      ${state.categories.map((category) => `
        <button class="category-button ${category === currentValue ? 'active' : ''}" type="button" data-category="${escapeHtml(category)}"><span>◇</span> ${escapeHtml(category)}</button>
      `).join('')}
    `;
    categoryList.querySelectorAll('[data-category]').forEach((button) => {
      button.addEventListener('click', () => {
        filter.value = button.dataset.category;
        categoryList.querySelectorAll('.category-button').forEach((item) => item.classList.toggle('active', item === button));
        renderCatalog();
      });
    });
  }
}

function renderPopularGames() {
  const container = document.getElementById('popular-games');
  if (!container) return;

  const featured = state.games.slice(0, 7);
  if (!featured.length) {
    container.innerHTML = '<div class="empty-state">Data game belum tersedia.</div>';
    return;
  }

  container.innerHTML = featured.map((game) => {
    const firstVariant = game.variants[0] || { price: 0, label: 'Diamond' };
    return `
      <article class="game-card">
        <img src="${escapeHtml(game.banner || game.logo)}" alt="${escapeHtml(game.name)}" loading="lazy" />
        <div class="game-meta">
          <h3>${escapeHtml(game.name)}</h3>
          <span class="card-tag">${escapeHtml(game.category)}</span>
        </div>
        <div class="price-row">
          <span>Mulai dari</span>
          <strong>${formatRupiah(firstVariant.price)}</strong>
        </div>
        <button class="button button-primary" type="button" data-game-id="${escapeHtml(game.id)}">Top Up <span aria-hidden="true">→</span></button>
      </article>
    `;
  }).join('');

  container.querySelectorAll('[data-game-id]').forEach((button) => {
    button.addEventListener('click', () => selectGameById(button.dataset.gameId));
  });
}

function renderCatalog() {
  const container = document.getElementById('product-grid');
  if (!container) return;

  const searchValue = (document.getElementById('search-input')?.value || '').trim().toLowerCase();
  const categoryFilter = document.getElementById('category-filter')?.value || 'all';
  const sortFilter = document.getElementById('sort-filter')?.value || 'featured';

  let products = state.games.flatMap((game) => (game.variants || []).map((variant) => ({ game, variant })));

  if (searchValue) {
    products = products.filter(({ game, variant }) =>
      `${game.name} ${game.description} ${variant.label}`.toLowerCase().includes(searchValue)
    );
  }
  if (categoryFilter !== 'all') products = products.filter(({ game }) => game.category === categoryFilter);

  if (sortFilter === 'price-low') {
    products.sort((a, b) => Number(a.variant.price) - Number(b.variant.price));
  } else if (sortFilter === 'price-high') {
    products.sort((a, b) => Number(b.variant.price) - Number(a.variant.price));
  } else if (sortFilter === 'name') {
    products.sort((a, b) => a.game.name.localeCompare(b.game.name) || a.variant.label.localeCompare(b.variant.label));
  } else {
    products.sort((a, b) => Number(Boolean(b.game.featured)) - Number(Boolean(a.game.featured)));
  }

  if (!products.length) {
    container.innerHTML = '<div class="empty-state">Produk yang Anda cari belum tersedia.</div>';
    return;
  }

  container.innerHTML = products.map(({ game, variant }) => {
    return `
      <article class="product-card">
        <div class="product-card-image">
          <img src="${escapeHtml(game.banner || game.logo)}" alt="${escapeHtml(game.name)}" loading="lazy" />
          <span class="product-game-label">${escapeHtml(game.name)}</span>
        </div>
        <div class="product-meta">
          <h3>${escapeHtml(variant.label)}</h3>
          ${variant.bonus ? `<span class="product-bonus">${escapeHtml(variant.bonus)}</span>` : ''}
        </div>
        <div class="price-row">
          <span>${escapeHtml(game.category)}</span>
          <span class="product-price">${formatRupiah(variant.price)}</span>
        </div>
        <button class="button button-primary" type="button" data-game-id="${escapeHtml(game.id)}" data-variant-key="${escapeHtml(variant.key)}"><span aria-hidden="true">🛒</span> Beli Sekarang</button>
      </article>
    `;
  }).join('');

  container.querySelectorAll('[data-game-id]').forEach((button) => {
    button.addEventListener('click', () => selectGameById(button.dataset.gameId, button.dataset.variantKey));
  });
}

async function selectGameById(gameId, variantKey) {
  try {
    const game = await fetchJson(`${API_BASE}/games/${encodeURIComponent(gameId)}`);
    selectGame(game, variantKey);
    document.getElementById('selected-product')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  } catch (error) {
    console.error('Failed to select game:', error);
  }
}

function selectGame(game, variantKey) {
  state.selectedGame = game;
  state.selectedVariant = game.variants.find((variant) => variant.key === variantKey) || game.variants[0] || null;
  renderSelectedProduct();
  updateCheckoutSummary();
}

function renderSelectedProduct() {
  const container = document.getElementById('selected-product');
  if (!container || !state.selectedGame) return;

  const options = state.selectedGame.variants.map((option) => {
    const selectedClass = option.key === (state.selectedVariant?.key || state.selectedGame.variants[0].key) ? 'selected' : '';
    return `
      <button type="button" class="option-item ${selectedClass}" data-variant-key="${escapeHtml(option.key)}">
        <span><strong>${escapeHtml(option.label)}</strong><br /><small>${escapeHtml(option.bonus || 'Pilih nominal ini')}</small></span>
        <strong>${formatRupiah(option.price)}</strong>
      </button>
    `;
  }).join('');

  container.innerHTML = `
    <div class="detail-media">
      <img src="${escapeHtml(state.selectedGame.banner || state.selectedGame.logo)}" alt="${escapeHtml(state.selectedGame.name)}" loading="lazy" />
    </div>
    <div class="product-meta-line">
      <span class="meta-chip">${escapeHtml(state.selectedGame.category)}</span>
      <span class="meta-chip">${escapeHtml(state.selectedGame.status)}</span>
      <span class="meta-chip">Top Up Instant</span>
    </div>
    <h3>${escapeHtml(state.selectedGame.name)}</h3>
    <p class="card-body">${escapeHtml(state.selectedGame.description)}</p>
    <div class="option-list">${options}</div>
    <div class="order-summary">
      <div class="summary-row">
        <span>Nominal terpilih</span>
        <strong>${escapeHtml(state.selectedVariant?.label || state.selectedGame.variants[0].label)}</strong>
      </div>
      <div class="summary-row">
        <span>Harga</span>
        <strong>${formatRupiah(state.selectedVariant?.price || state.selectedGame.variants[0].price)}</strong>
      </div>
    </div>
  `;

  container.querySelectorAll('[data-variant-key]').forEach((button) => {
    button.addEventListener('click', () => {
      const selectedKey = button.dataset.variantKey;
      state.selectedVariant = state.selectedGame.variants.find((option) => option.key === selectedKey) || state.selectedGame.variants[0];
      renderSelectedProduct();
      updateCheckoutSummary();
      const checkoutVariantKey = document.getElementById('checkout-variant-key');
      if (checkoutVariantKey) checkoutVariantKey.value = state.selectedVariant.key;
    });
  });

  const checkoutGameId = document.getElementById('checkout-game-id');
  if (checkoutGameId) checkoutGameId.value = state.selectedGame.id;

  const checkoutVariantKey = document.getElementById('checkout-variant-key');
  if (checkoutVariantKey) checkoutVariantKey.value = state.selectedVariant.key;
}

let voucherValidationSequence = 0;
async function updateCheckoutSummary() {
  const summaryPrice = document.getElementById('summary-price');
  const summaryAdmin = document.getElementById('summary-admin');
  const summaryDiscount = document.getElementById('summary-discount');
  const summaryTotal = document.getElementById('summary-total');

  if (!summaryPrice) return;

  const price = Number(state.selectedVariant?.price || 0);
  const adminFee = Number(state.siteSettings.admin_fee ?? 1500);
  const voucherCode = document.getElementById('voucher-code')?.value || '';
  const validationSequence = ++voucherValidationSequence;
  let discount = 0;
  const feedback = document.getElementById('checkout-voucher-feedback');
  if (feedback) {
    feedback.hidden = true;
    feedback.classList.remove('success');
  }
  const normalizedVoucherCode = voucherCode.trim().toUpperCase();
  if (normalizedVoucherCode && !/^[A-Z0-9_-]{3,30}$/.test(normalizedVoucherCode)) {
    if (feedback) {
      feedback.textContent = 'Kode voucher harus 3–30 karakter (huruf, angka, - atau _).';
      feedback.hidden = false;
    }
  } else if (normalizedVoucherCode) {
    try {
      const result = await fetchJson(`${API_BASE}/vouchers/validate`, {
        method: 'POST',
        body: JSON.stringify({ code: normalizedVoucherCode, price })
      });
      if (validationSequence !== voucherValidationSequence) return;
      discount = Number(result.discount || 0);
      if (feedback) {
        feedback.textContent = result.message;
        feedback.classList.add('success');
        feedback.hidden = false;
      }
    } catch (error) {
      if (validationSequence !== voucherValidationSequence) return;
      if (feedback) {
        feedback.textContent = getErrorMessage(error, 'Voucher tidak valid.');
        feedback.hidden = false;
      }
    }
  }
  if (validationSequence !== voucherValidationSequence) return;
  const total = Math.max(price + adminFee - discount, 0);

  summaryPrice.textContent = formatRupiah(price);
  summaryAdmin.textContent = formatRupiah(adminFee);
  summaryDiscount.textContent = formatRupiah(discount);
  summaryTotal.textContent = formatRupiah(total);
}

async function handleCheckoutSubmit(event) {
  event.preventDefault();

  const payload = {
    gameId: document.getElementById('checkout-game-id').value,
    variantKey: document.getElementById('checkout-variant-key').value,
    customerName: document.getElementById('customer-name').value,
    customerPhone: document.getElementById('customer-phone').value,
    customerEmail: document.getElementById('customer-email').value,
    userIdInput: document.getElementById('user-id-input').value,
    serverId: document.getElementById('server-id').value,
    paymentMethod: document.getElementById('payment-method').value,
    voucherCode: document.getElementById('voucher-code').value,
    pushSubscription: getSavedCustomerPushSubscription(),
    note: 'Checkout dari landing page'
  };

  try {
    const result = await fetchJson(`${API_BASE}/orders`, {
      method: 'POST',
      body: JSON.stringify(payload)
    });

    const targetOrderId = result.order?.id || '';
    const pushMessage = result.pushNotificationMessage ? ` ${result.pushNotificationMessage}` : '';
    if (pushMessage && document.getElementById('customer-push-feedback')) {
      const pushFeedback = document.getElementById('customer-push-feedback');
      pushFeedback.textContent = result.pushNotificationMessage;
      pushFeedback.classList.add('success');
      pushFeedback.hidden = false;
    }
    alert(`Pesanan berhasil dibuat. ID Pesanan: ${targetOrderId}.${pushMessage}`);
    document.getElementById('checkout-form').reset();
    updateCustomerAccountUI();
    if (targetOrderId) {
      document.getElementById('order-id-input').value = targetOrderId;
      await getOrderResult(targetOrderId);
      document.getElementById('pesanan')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  } catch (error) {
    alert(getErrorMessage(error, 'Tidak dapat membuat pesanan.'));
  }
}

async function getOrderResult(orderId, { quiet = false } = {}) {
  const resultContainer = document.getElementById('order-result');
  if (!resultContainer) return;

  if (!orderId) {
    resultContainer.innerHTML = '<div class="empty-state">Masukkan ID pesanan untuk melihat status transaksi.</div>';
    return;
  }
  if (state.trackedOrderId && state.trackedOrderId !== orderId) {
    window.clearInterval(state.orderPollTimer);
    state.trackedOrderStatus = null;
  }

  try {
    const order = await fetchJson(`${API_BASE}/orders/${orderId}`);
    const statusChanged = state.trackedOrderId === order.id
      && state.trackedOrderStatus
      && state.trackedOrderStatus !== order.status;
    state.trackedOrderId = order.id;
    state.trackedOrderStatus = order.status;
    const history = (order.orderHistory || []).map((item) => `
      <li>${escapeHtml(item.status)} — ${escapeHtml(item.note || 'Tidak ada catatan')} (${new Date(item.createdAt).toLocaleString('id-ID')})</li>
    `).join('');

    const proofForm = order.status === 'Menunggu Pembayaran' ? `
      <form id="payment-proof-form" class="form-stack" style="margin-top: 18px;">
        <label for="payment-proof">Upload bukti pembayaran (JPG, PNG, WEBP, PDF; maks. 5 MB)</label>
        <input id="payment-proof" class="input" type="file" name="proof" accept="image/jpeg,image/png,image/webp,application/pdf" required />
        <button class="button button-primary" type="submit">Kirim Bukti Pembayaran</button>
      </form>
    ` : '';
    const paymentDetails = order.paymentImageUrl || order.paymentInstructions ? `
      <div class="payment-order-details">
        <h4>Nomor / detail pembayaran · ${escapeHtml(order.paymentMethod)}</h4>
        ${order.paymentImageUrl ? `<img src="${escapeHtml(order.paymentImageUrl)}" alt="Gambar pembayaran ${escapeHtml(order.paymentMethod)}" loading="lazy" />` : ''}
        ${order.paymentInstructions ? `<p>${escapeHtml(order.paymentInstructions)}</p>` : ''}
      </div>
    ` : '';
    resultContainer.innerHTML = `
      <div class="panel">
        <h3>Detail Pesanan ${escapeHtml(order.id)}</h3>
        ${statusChanged ? '<p class="badge">Status pesanan baru saja diperbarui.</p>' : ''}
        <div class="form-grid">
          <div><strong>Game:</strong> ${escapeHtml(order.gameName)}</div>
          <div><strong>Nominal:</strong> ${escapeHtml(order.variantName)}</div>
          <div><strong>User ID:</strong> ${escapeHtml(order.userIdInput)}</div>
          <div><strong>Server:</strong> ${escapeHtml(order.serverId || '-')}</div>
          <div><strong>Total:</strong> ${formatRupiah(order.totalAmount)}</div>
          <div><strong>Metode Pembayaran:</strong> ${escapeHtml(order.paymentMethod)}</div>
          <div><strong>Status Pesanan:</strong> <span class="status-pill status-${slugify(order.status)}">${escapeHtml(order.status)}</span></div>
          <div><strong>Tanggal:</strong> ${new Date(order.createdAt).toLocaleString('id-ID')}</div>
        </div>
        <div style="margin-top: 18px;">
          <h4>Riwayat Status</h4>
          <ul>${history || '<li>Belum ada riwayat status.</li>'}</ul>
        </div>
        ${proofForm}
      </div>
    `;
    if (!quiet) {
      window.clearInterval(state.orderPollTimer);
      state.orderPollTimer = window.setInterval(() => getOrderResult(order.id, { quiet: true }), 10000);
    }
  } catch (error) {
    if (!quiet) resultContainer.innerHTML = `<div class="empty-state">${escapeHtml(getErrorMessage(error, 'Pesanan tidak ditemukan.'))}</div>`;
  }
}

async function handlePaymentProofSubmit(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const orderId = state.trackedOrderId;
  const fileInput = form.querySelector('input[type="file"]');
  if (!orderId || !fileInput?.files?.length) return;

  const button = form.querySelector('button[type="submit"]');
  button.disabled = true;
  try {
    const formData = new FormData(form);
    await fetchJson(`${API_BASE}/orders/${encodeURIComponent(orderId)}/upload-proof`, {
      method: 'POST',
      body: formData
    });
    await getOrderResult(orderId);
  } catch (error) {
    alert(error.message || 'Gagal mengirim bukti pembayaran.');
    button.disabled = false;
  }
}

async function loadNotifications(userId = 'demo-user-1') {
  const container = document.getElementById('notification-list');
  if (!container) return;

  try {
    const result = await fetchJson(`${API_BASE}/notifications?userId=${encodeURIComponent(userId)}`);
    state.notifications = result.items || [];

    if (!state.notifications.length) {
      container.innerHTML = '<div class="empty-state">Belum ada notifikasi.</div>';
      return;
    }

    container.innerHTML = state.notifications.map((notification) => `
      <article class="notification-card ${notification.is_read ? '' : 'unread'}">
        <strong>${escapeHtml(notification.title)}</strong>
        <p class="card-body">${escapeHtml(notification.message)}</p>
        <small>${new Date(notification.created_at).toLocaleString('id-ID')}</small>
      </article>
    `).join('');
  } catch (error) {
    console.error('Notification fetch failed:', error);
  }
}

async function initAdminPage() {
  const tableBody = document.getElementById('admin-order-table');
  if (!tableBody) return;
  const loginForm = document.getElementById('admin-login-form');
  const loginError = document.getElementById('admin-login-error');
  const dashboard = document.getElementById('admin-dashboard');
  const mobileNavigation = document.getElementById('admin-mobile-navigation');
  const adminPages = {
    overview: ['Dashboard', 'RINGKASAN TOKO', 'Pantau pesanan dan aktivitas tokomu di satu tempat.'],
    orders: ['Kelola pesanan', 'TRANSAKSI', 'Periksa detail dan perbarui status pesanan pelanggan.'],
    products: ['Produk & gambar', 'KATALOG', 'Kelola produk, nominal, gambar, dan banner toko.'],
    categories: ['Kategori', 'PENGELOMPOKAN', 'Kelola kategori produk yang ditampilkan di toko.'],
    payments: ['Metode pembayaran', 'CHECKOUT', 'Atur metode pembayaran yang tersedia saat checkout.'],
    fee: ['Biaya admin', 'CHECKOUT', 'Atur biaya admin yang ditambahkan pada pesanan.'],
    maintenance: ['Maintenance', 'STATUS WEBSITE', 'Atur status layanan dan pesan maintenance website.'],
    security: ['Keamanan', 'KEAMANAN AKUN', 'Ubah kata sandi dan lindungi akses admin.'],
    vouchers: ['Voucher', 'PROMO CHECKOUT', 'Buat dan kelola voucher untuk pelanggan.'],
    customers: ['Akun pelanggan', 'AKUN PELANGGAN', 'Kelola status akun pelanggan yang terdaftar.'],
    contacts: ['Kontak & pesan', 'HUBUNGI TOKO', 'Atur kontak publik dan kelola pesan pengunjung.'],
    content: ['Teks website', 'KONTEN WEBSITE', 'Ubah teks yang tampil di halaman toko.']
  };
  let adminPage = 'overview';
  const renderAdminPage = (page) => {
    if (!adminPages[page]) return;
    adminPage = page;
    const [title, kicker, description] = adminPages[page];
    document.getElementById('admin-top-search-container').hidden = page !== 'orders';
    document.getElementById('admin-page-title').textContent = title;
    document.getElementById('admin-page-kicker').textContent = kicker;
    document.getElementById('admin-page-description').textContent = description;
    document.title = `${title} | KRIS DIAMOND SHOP`;
    dashboard.querySelectorAll('[data-admin-page]').forEach((section) => {
      section.hidden = section.dataset.adminPage !== page;
    });
    document.querySelectorAll('[data-admin-page-link]').forEach((link) => {
      const isCurrentPage = link.dataset.adminPageLink === page;
      link.classList.toggle('active', isCurrentPage);
      if (isCurrentPage) link.setAttribute('aria-current', 'page');
      else link.removeAttribute('aria-current');
    });
  };
  const pageFromPath = () => window.location.pathname.replace(/\/+$/, '').split('/')[2] || 'overview';
  const requestedAdminPage = pageFromPath();
  renderAdminPage(adminPages[requestedAdminPage] ? requestedAdminPage : 'overview');
  const showLoginError = (message) => {
    loginError.textContent = message;
    loginError.hidden = !message;
  };
  mobileNavigation?.querySelectorAll('[data-admin-page-link]').forEach((link) => {
    link.addEventListener('click', () => {
      mobileNavigation.open = false;
    });
  });
  document.addEventListener('click', (event) => {
    if (mobileNavigation?.open && !mobileNavigation.contains(event.target)) {
      mobileNavigation.open = false;
    }
  });

  const renderAdminOrders = (orders) => {
    tableBody.innerHTML = orders.length ? orders.map((order) => `
      <tr>
        <td><strong>${escapeHtml(order.id)}</strong><br /><small>${new Date(order.createdAt).toLocaleString('id-ID')}</small></td>
        <td>${escapeHtml(order.customerName)}<br /><small>${escapeHtml(order.customerPhone)}</small></td>
        <td>${escapeHtml(order.gameName)}<br /><small>${escapeHtml(order.variantName)}</small></td>
        <td><strong>${formatRupiah(order.totalAmount)}</strong></td>
        <td><span class="status-pill status-${slugify(order.status)}">${escapeHtml(order.status)}</span></td>
        <td>${escapeHtml(order.note || '-')}</td>
        <td>
          <select class="select" data-order-id="${escapeHtml(order.id)}" data-current-status="${escapeHtml(order.status)}" aria-label="Ubah status pesanan ${escapeHtml(order.id)}">
            ${['Menunggu Pembayaran','Menunggu Verifikasi','Pembayaran Berhasil','Sedang Diproses','Berhasil','Gagal','Dibatalkan','Refund'].map((status) => `
              <option value="${status}" ${status === order.status ? 'selected' : ''}>${status}</option>
            `).join('')}
          </select>
          ${['Gagal', 'Refund', 'Dibatalkan'].includes(order.status) ? `<button class="button button-danger button-small" type="button" data-delete-order="${escapeHtml(order.id)}">Hapus</button>` : ''}
        </td>
      </tr>
    `).join('') : '<tr><td colspan="7"><div class="empty-state">Belum ada pesanan yang cocok.</div></td></tr>';

    tableBody.querySelectorAll('select').forEach((select) => {
      select.addEventListener('change', async (event) => {
        const orderId = event.target.dataset.orderId;
        const nextStatus = event.target.value;
        const previousStatus = event.target.dataset.currentStatus;
        const note = prompt(`Catatan untuk status ${nextStatus}:`, 'Status diperbarui oleh admin.');
        if (note === null) {
          event.target.value = previousStatus;
          return;
        }
        try {
          event.target.disabled = true;
          await fetchJson(`${API_BASE}/admin/orders/${encodeURIComponent(orderId)}/status`, {
            method: 'PATCH',
            body: JSON.stringify({ status: nextStatus, note: note || 'Status diperbarui oleh admin.' })
          });
          await refreshData();
        } catch (error) {
          alert(getErrorMessage(error, 'Gagal mengubah status pesanan.'));
          event.target.value = previousStatus;
          event.target.disabled = false;
        }
      });
    });
    tableBody.querySelectorAll('[data-delete-order]').forEach((button) => {
      button.addEventListener('click', async () => {
        const orderId = button.dataset.deleteOrder;
        if (!confirm(`Hapus pesanan ${orderId} secara permanen? Riwayat dan bukti pembayarannya juga akan dihapus.`)) return;
        button.disabled = true;
        try {
          await fetchJson(`${API_BASE}/admin/orders/${encodeURIComponent(orderId)}`, { method: 'DELETE' });
          await refreshData();
        } catch (error) {
          alert(getErrorMessage(error, 'Gagal menghapus pesanan.'));
          button.disabled = false;
        }
      });
    });
  };

  const drawRevenueChart = (orders) => {
    const chart = document.getElementById('admin-revenue-chart');
    const labels = document.getElementById('admin-chart-labels');
    if (!chart || !labels) return;

    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const days = Array.from({ length: 7 }, (_, index) => {
      const date = new Date(today);
      date.setDate(today.getDate() - (6 - index));
      return date;
    });
    const amounts = days.map((day) => orders.reduce((total, order) => {
      const orderDate = new Date(order.createdAt);
      return orderDate.toDateString() === day.toDateString() ? total + Number(order.totalAmount || 0) : total;
    }, 0));
    const max = Math.max(...amounts, 1);
    const points = amounts.map((amount, index) => {
      const x = 8 + (index * 84);
      const y = 110 - ((amount / max) * 90);
      return `${x},${y}`;
    }).join(' ');
    const polygonPoints = `8,118 ${points} 512,118`;

    chart.innerHTML = `
      <svg viewBox="0 0 520 126" role="img" aria-label="Grafik nilai pesanan tujuh hari terakhir">
        <defs>
          <linearGradient id="revenue-fill" x1="0" x2="0" y1="0" y2="1">
            <stop offset="0%" stop-color="#9865ff" stop-opacity=".38" />
            <stop offset="100%" stop-color="#713cff" stop-opacity="0" />
          </linearGradient>
        </defs>
        <path d="M 8 28 H 512 M 8 72 H 512 M 8 116 H 512" stroke="rgba(174,157,220,.12)" stroke-dasharray="4 6" fill="none" />
        <polygon points="${polygonPoints}" fill="url(#revenue-fill)" />
        <polyline points="${points}" fill="none" stroke="#a57aff" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" />
        ${amounts.map((amount, index) => {
          const x = 8 + (index * 84);
          const y = 110 - ((amount / max) * 90);
          return `<circle cx="${x}" cy="${y}" r="3" fill="#d9c8ff" stroke="#8655fa" stroke-width="2" />`;
        }).join('')}
      </svg>
    `;
    labels.innerHTML = days.map((day) => `<span>${day.toLocaleDateString('id-ID', { weekday: 'short' })}</span>`).join('');
  };

  const renderLatestOrders = (orders) => {
    const container = document.getElementById('admin-latest-orders');
    if (!container) return;
    const latest = orders.slice(0, 4);
    if (!latest.length) {
      container.innerHTML = '<div class="empty-state">Belum ada pesanan masuk.</div>';
      return;
    }
    container.innerHTML = latest.map((order) => `
      <article class="latest-order">
        <span class="latest-order-icon" aria-hidden="true">✦</span>
        <span class="latest-order-detail"><strong>${escapeHtml(order.customerName)} · ${escapeHtml(order.gameName)}</strong><small>${escapeHtml(order.id)} · ${escapeHtml(order.status)}</small></span>
        <span class="latest-order-price">${formatRupiah(order.totalAmount)}</span>
      </article>
    `).join('');
  };

  const setFeatureFeedback = (id, message, success = false) => {
    const element = document.getElementById(id);
    if (!element) return;
    element.textContent = message;
    element.classList.toggle('success', success);
    element.hidden = !message;
  };

  const renderProductVariants = (variants = [{ key: '', label: '', price: '' }]) => {
    const list = document.getElementById('product-variant-list');
    if (!list) return;
    list.innerHTML = variants.map((variant) => `
      <div class="product-variant-row">
        <input type="hidden" data-variant-key value="${escapeHtml(variant.key || '')}" />
        <label>Nama nominal<input class="input" data-variant-label maxlength="120" placeholder="Contoh: 100 Diamond" value="${escapeHtml(variant.label || '')}" required /></label>
        <label>Harga (Rp)<input class="input" data-variant-price type="number" min="0" step="1" placeholder="15000" value="${escapeHtml(variant.price ?? '')}" required /></label>
        <button class="button button-danger button-small" type="button" data-remove-variant aria-label="Hapus nominal">Hapus</button>
      </div>
    `).join('');
  };
  renderProductVariants();

  const collectProductVariants = () => {
    const rows = [...document.querySelectorAll('#product-variant-list .product-variant-row')];
    if (!rows.length) {
      setFeatureFeedback('product-feedback', 'Tambahkan minimal satu nominal produk.');
      return null;
    }
    const usedKeys = new Set();
    const variants = [];
    for (const [index, row] of rows.entries()) {
      const label = row.querySelector('[data-variant-label]').value.trim();
      const price = Number(row.querySelector('[data-variant-price]').value);
      if (!label || !Number.isSafeInteger(price) || price < 0) {
        setFeatureFeedback('product-feedback', 'Isi nama nominal dan harga Rupiah dengan benar.');
        return null;
      }
      let key = row.querySelector('[data-variant-key]').value.trim();
      if (!key) {
        const base = `nominal-${slugify(label).slice(0, 60) || index + 1}`;
        key = base;
        let suffix = 2;
        while (usedKeys.has(key)) key = `${base}-${suffix++}`;
      }
      if (usedKeys.has(key)) {
        setFeatureFeedback('product-feedback', 'Setiap nominal harus memiliki identitas unik. Hapus lalu tambahkan ulang nominal yang duplikat.');
        return null;
      }
      usedKeys.add(key);
      variants.push({ key, label, price });
    }
    return variants;
  };

  const renderAdminProducts = () => {
    const table = document.getElementById('admin-product-table');
    if (!table) return;
    table.innerHTML = state.adminGames.length ? state.adminGames.map((game) => `
      <tr>
        <td><strong>${escapeHtml(game.name)}</strong><br /><small>${escapeHtml(game.id)}</small></td>
        <td>${escapeHtml(game.category)}</td>
        <td>${game.variants.length}</td>
        <td><span class="status-pill status-${slugify(game.status)}">${escapeHtml(game.status)}</span></td>
        <td><span class="status-pill ${game.isActive ? 'status-berhasil' : 'status-gagal'}">${game.isActive ? 'Aktif' : 'Nonaktif'}</span></td>
        <td><button class="button button-glass button-small" type="button" data-toggle-product="${escapeHtml(game.id)}">${game.isActive ? 'Nonaktifkan' : 'Aktifkan'}</button><button class="button button-glass button-small" type="button" data-edit-product="${escapeHtml(game.id)}">Edit</button><button class="button button-danger button-small" type="button" data-delete-product="${escapeHtml(game.id)}">Hapus</button></td>
      </tr>
    `).join('') : '<tr><td colspan="6"><div class="empty-state">Belum ada produk.</div></td></tr>';

    table.querySelectorAll('[data-edit-product]').forEach((button) => {
      button.addEventListener('click', () => {
        const game = state.adminGames.find((item) => item.id === button.dataset.editProduct);
        if (!game) return;
        document.getElementById('product-original-id').value = game.id;
        document.getElementById('product-id').value = game.id;
        document.getElementById('product-id').disabled = true;
        document.getElementById('product-name').value = game.name;
        document.getElementById('product-category').value = game.category;
        document.getElementById('product-description').value = game.description || '';
        document.getElementById('product-logo').value = game.logo || '';
        document.getElementById('product-banner').value = game.banner || '';
        document.getElementById('product-status').value = game.status || 'Tersedia';
        document.getElementById('product-active').checked = game.isActive !== false;
        renderProductVariants(game.variants);
        document.getElementById('product-featured').checked = Boolean(game.featured);
        document.getElementById('product-bestseller').checked = Boolean(game.bestseller);
        document.getElementById('save-product-button').textContent = 'Simpan perubahan';
        document.getElementById('admin-products').scrollIntoView({ behavior: 'smooth' });
      });
    });
    table.querySelectorAll('[data-toggle-product]').forEach((button) => {
      button.addEventListener('click', async () => {
        const game = state.adminGames.find((item) => item.id === button.dataset.toggleProduct);
        if (!game) return;
        button.disabled = true;
        try {
          await fetchJson(`${API_BASE}/admin/games/${encodeURIComponent(game.id)}/active`, {
            method: 'PATCH',
            body: JSON.stringify({ isActive: !game.isActive })
          });
          await loadAdminProducts();
        } catch (error) {
          alert(getErrorMessage(error, 'Gagal mengubah status produk.'));
          button.disabled = false;
        }
      });
    });
    table.querySelectorAll('[data-delete-product]').forEach((button) => {
      button.addEventListener('click', async () => {
        if (!confirm(`Hapus produk ${button.dataset.deleteProduct}? Produk yang memiliki pesanan tidak bisa dihapus.`)) return;
        button.disabled = true;
        try {
          await fetchJson(`${API_BASE}/admin/games/${encodeURIComponent(button.dataset.deleteProduct)}`, { method: 'DELETE' });
          await loadAdminProducts();
        } catch (error) {
          alert(getErrorMessage(error, 'Gagal menghapus produk.'));
          button.disabled = false;
        }
      });
    });
  };

  const loadAdminProducts = async () => {
    const result = await fetchJson(`${API_BASE}/admin/games`);
    state.adminGames = result.items || [];
    renderAdminProducts();
  };

  const loadAdminCategories = async () => {
    const result = await fetchJson(`${API_BASE}/admin/categories`);
    const categories = result.items || [];
    const list = document.getElementById('admin-category-list');
    const options = document.getElementById('admin-category-options');
    if (options) options.innerHTML = categories.filter((category) => category.isActive)
      .map((category) => `<option value="${escapeHtml(category.name)}"></option>`).join('');
    if (list) {
      list.innerHTML = categories.map((category) => `
        <div class="admin-category-chip"><span>${escapeHtml(category.name)} · ${category.isActive ? 'Aktif' : 'Nonaktif'}</span><button type="button" class="button button-glass button-small" data-toggle-category="${escapeHtml(category.name)}" data-is-active="${category.isActive}">${category.isActive ? 'Nonaktifkan' : 'Aktifkan'}</button><button type="button" class="button button-danger button-small" data-delete-category="${escapeHtml(category.name)}">Hapus</button></div>
      `).join('') || '<div class="empty-state">Belum ada kategori.</div>';
      list.querySelectorAll('[data-toggle-category]').forEach((button) => {
        button.addEventListener('click', async () => {
          button.disabled = true;
          try {
            await fetchJson(`${API_BASE}/admin/categories/${encodeURIComponent(button.dataset.toggleCategory)}/active`, {
              method: 'PATCH',
              body: JSON.stringify({ isActive: button.dataset.isActive !== 'true' })
            });
            await Promise.all([loadAdminCategories(), loadAdminProducts()]);
          } catch (error) {
            setFeatureFeedback('category-feedback', getErrorMessage(error, 'Gagal mengubah status kategori.'));
            button.disabled = false;
          }
        });
      });
      list.querySelectorAll('[data-delete-category]').forEach((button) => {
        button.addEventListener('click', async () => {
          if (!confirm(`Hapus kategori ${button.dataset.deleteCategory}?`)) return;
          try {
            await fetchJson(`${API_BASE}/admin/categories/${encodeURIComponent(button.dataset.deleteCategory)}`, { method: 'DELETE' });
            await loadAdminCategories();
          } catch (error) {
            setFeatureFeedback('category-feedback', getErrorMessage(error, 'Gagal menghapus kategori.'));
          }
        });
      });
    }
  };

  const loadAdminGallery = async () => {
    const container = document.getElementById('image-gallery');
    if (!container) return;
    const result = await fetchJson(`${API_BASE}/admin/gallery`);
    const images = result.items || [];
    container.innerHTML = images.length ? images.map((image) => `
      <article class="gallery-image-card">
        <img src="${escapeHtml(image.url)}" alt="Gambar ${escapeHtml(image.name)}" loading="lazy" />
        <small>${escapeHtml(image.name)}</small>
        <div><button class="button button-glass button-small" type="button" data-use-logo="${escapeHtml(image.url)}">Jadikan gambar kartu</button><button class="button button-glass button-small" type="button" data-use-banner="${escapeHtml(image.url)}">Jadikan banner produk</button><button class="button button-glass button-small" type="button" data-use-payment="${escapeHtml(image.url)}">Jadikan QR pembayaran</button><button class="button button-glass button-small" type="button" data-use-hero="${escapeHtml(image.url)}">Jadikan banner utama</button><button class="button button-glass button-small" type="button" data-use-site-logo="${escapeHtml(image.url)}">Jadikan logo website</button></div>
        <button class="button button-danger button-small" type="button" data-delete-image="${escapeHtml(image.name)}">Hapus gambar</button>
      </article>
    `).join('') : '<div class="empty-state">Galeri masih kosong. Upload gambar untuk mulai menggunakannya.</div>';
    container.querySelectorAll('[data-use-logo]').forEach((button) => button.addEventListener('click', () => {
      document.getElementById('product-logo').value = button.dataset.useLogo;
    }));
    container.querySelectorAll('[data-use-banner]').forEach((button) => button.addEventListener('click', () => {
      document.getElementById('product-banner').value = button.dataset.useBanner;
    }));
    container.querySelectorAll('[data-use-payment]').forEach((button) => button.addEventListener('click', () => {
      document.getElementById('payment-method-image').value = button.dataset.usePayment;
      document.getElementById('admin-payments').scrollIntoView({ behavior: 'smooth', block: 'center' });
    }));
    container.querySelectorAll('[data-use-hero]').forEach((button) => button.addEventListener('click', () => {
      const inputs = [...document.querySelectorAll('[data-hero-banner-url]')];
      const urls = inputs.map((input) => input.value.trim()).filter(Boolean);
      if (!urls.includes(button.dataset.useHero)) urls.push(button.dataset.useHero);
      renderHeroBannerUrlList(urls.slice(0, 10));
      document.getElementById('hero-banner-form').scrollIntoView({ behavior: 'smooth', block: 'center' });
    }));
    container.querySelectorAll('[data-use-site-logo]').forEach((button) => button.addEventListener('click', () => {
      document.getElementById('brand-logo-url').value = button.dataset.useSiteLogo;
      document.getElementById('brand-logo-url').scrollIntoView({ behavior: 'smooth', block: 'center' });
    }));
    container.querySelectorAll('[data-delete-image]').forEach((button) => button.addEventListener('click', async () => {
      if (!confirm(`Hapus gambar ${button.dataset.deleteImage} dari galeri?`)) return;
      try {
        await fetchJson(`${API_BASE}/admin/gallery/${encodeURIComponent(button.dataset.deleteImage)}`, { method: 'DELETE' });
        await loadAdminGallery();
      } catch (error) {
        setFeatureFeedback('gallery-feedback', getErrorMessage(error, 'Gagal menghapus gambar.'));
      }
    }));
  };

  const loadAdminVouchers = async () => {
    const table = document.getElementById('admin-voucher-table');
    if (!table) return;
    const result = await fetchJson(`${API_BASE}/admin/vouchers`);
    const vouchers = result.items || [];
    table.innerHTML = vouchers.length ? vouchers.map((voucher) => `
      <tr>
        <td><strong>${escapeHtml(voucher.code)}</strong></td>
        <td>${voucher.discount_type === 'percent' ? `${voucher.discount_value}%` : formatRupiah(voucher.discount_value)}</td>
        <td>${voucher.uses}${voucher.max_uses ? ` / ${voucher.max_uses}` : ' / ∞'}</td>
        <td>${voucher.starts_at ? `Mulai ${new Date(voucher.starts_at).toLocaleString('id-ID')}<br />` : ''}${voucher.expires_at ? `Sampai ${new Date(voucher.expires_at).toLocaleString('id-ID')}` : 'Tanpa batas'}</td>
        <td>${voucher.active ? 'Aktif' : 'Nonaktif'} · ${voucher.is_public ? 'Publik' : 'Private'}
          <br /><small>${{
            everyone: 'Semua pengunjung',
            registered: 'Akun terverifikasi',
            new_accounts: 'Akun baru',
            existing_accounts: 'Akun lama'
          }[voucher.audience || 'everyone']}</small></td>
        <td><button class="button button-glass button-small" type="button" data-edit-voucher="${escapeHtml(voucher.code)}">Edit</button><button class="button button-danger button-small" type="button" data-delete-voucher="${escapeHtml(voucher.code)}">Hapus</button></td>
      </tr>
    `).join('') : '<tr><td colspan="6"><div class="empty-state">Belum ada voucher.</div></td></tr>';
    table.querySelectorAll('[data-edit-voucher]').forEach((button) => button.addEventListener('click', () => {
      const voucher = vouchers.find((item) => item.code === button.dataset.editVoucher);
      if (!voucher) return;
      document.getElementById('voucher-original-code').value = voucher.code;
      document.getElementById('voucher-admin-code').value = voucher.code;
      document.getElementById('voucher-discount-type').value = voucher.discount_type;
      document.getElementById('voucher-discount-value').value = voucher.discount_value;
      document.getElementById('voucher-discount-value').max = voucher.discount_type === 'percent' ? '100' : '';
      document.getElementById('voucher-max-uses').value = voucher.max_uses ?? '';
      document.getElementById('voucher-starts-at').value = toLocalDateTimeInput(voucher.starts_at);
      document.getElementById('voucher-expires-at').value = toLocalDateTimeInput(voucher.expires_at);
      document.getElementById('voucher-active').checked = Boolean(voucher.active);
      document.getElementById('voucher-is-public').checked = Boolean(voucher.is_public);
      document.getElementById('voucher-audience').value = voucher.audience || 'everyone';
      document.getElementById('save-voucher-button').textContent = 'Simpan perubahan';
      document.getElementById('admin-vouchers').scrollIntoView({ behavior: 'smooth', block: 'start' });
    }));
    table.querySelectorAll('[data-delete-voucher]').forEach((button) => button.addEventListener('click', async () => {
      if (!confirm(`Hapus voucher ${button.dataset.deleteVoucher}?`)) return;
      try {
        await fetchJson(`${API_BASE}/admin/vouchers/${encodeURIComponent(button.dataset.deleteVoucher)}`, { method: 'DELETE' });
        if (document.getElementById('voucher-original-code').value === button.dataset.deleteVoucher) resetVoucherForm();
        setFeatureFeedback('voucher-feedback', 'Voucher berhasil dihapus.', true);
        await loadAdminVouchers();
      } catch (error) {
        setFeatureFeedback('voucher-feedback', getErrorMessage(error, 'Gagal menghapus voucher.'));
      }
    }));
  };

  const loadAdminPaymentMethods = async () => {
    const table = document.getElementById('admin-payment-method-table');
    if (!table) return;
    const result = await fetchJson(`${API_BASE}/admin/payment-methods`);
    const methods = result.items || [];
    table.innerHTML = methods.length ? methods.map((method) => `
      <tr>
        <td><strong>${escapeHtml(method.name)}</strong><br /><small>${escapeHtml(method.id)}</small></td>
        <td>${escapeHtml(method.instructions || 'Belum diisi')}</td>
        <td>${method.image_url ? `<a href="${escapeHtml(method.image_url)}" target="_blank" rel="noreferrer">Lihat gambar ↗</a>` : '—'}</td>
        <td>${method.active ? 'Aktif' : 'Nonaktif'}</td>
        <td><button class="button button-glass button-small" type="button" data-edit-payment="${escapeHtml(method.id)}">Edit</button><button class="button button-danger button-small" type="button" data-delete-payment="${escapeHtml(method.id)}">Hapus</button></td>
      </tr>
    `).join('') : '<tr><td colspan="5"><div class="empty-state">Belum ada metode pembayaran.</div></td></tr>';

    table.querySelectorAll('[data-edit-payment]').forEach((button) => button.addEventListener('click', () => {
      const method = methods.find((item) => item.id === button.dataset.editPayment);
      if (!method) return;
      document.getElementById('payment-method-original-id').value = method.id;
      document.getElementById('payment-method-name').value = method.name;
      document.getElementById('payment-method-instructions').value = method.instructions || '';
      document.getElementById('payment-method-image').value = method.image_url || '';
      document.getElementById('payment-method-order').value = method.sort_order || 0;
      document.getElementById('payment-method-active').checked = Boolean(method.active);
      document.getElementById('save-payment-method').textContent = 'Simpan perubahan';
      document.getElementById('admin-payments').scrollIntoView({ behavior: 'smooth' });
    }));
    table.querySelectorAll('[data-delete-payment]').forEach((button) => button.addEventListener('click', async () => {
      if (!confirm(`Hapus metode pembayaran ${button.dataset.deletePayment}?`)) return;
      try {
        await fetchJson(`${API_BASE}/admin/payment-methods/${encodeURIComponent(button.dataset.deletePayment)}`, { method: 'DELETE' });
        await loadAdminPaymentMethods();
      } catch (error) {
        setFeatureFeedback('payment-method-feedback', getErrorMessage(error, 'Gagal menghapus metode pembayaran.'));
      }
    }));
  };

  let siteTextEntries = [];
  const renderSiteTextEntries = (filter = '') => {
    const container = document.getElementById('site-content-list');
    if (!container) return;
    const term = filter.trim().toLowerCase();
    const matches = siteTextEntries.map((entry, index) => ({ ...entry, index }))
      .filter((entry) => !term || entry.sourceText.toLowerCase().includes(term) || entry.replacementText.toLowerCase().includes(term));
    container.innerHTML = matches.length ? matches.map((entry) => `
      <label class="site-text-row"><span>${escapeHtml(entry.sourceText)}</span><textarea class="textarea" rows="2" data-site-text-index="${entry.index}">${escapeHtml(entry.replacementText)}</textarea></label>
    `).join('') : '<div class="empty-state">Tidak ada teks yang cocok.</div>';
    container.querySelectorAll('[data-site-text-index]').forEach((input) => {
      input.addEventListener('input', () => {
        siteTextEntries[Number(input.dataset.siteTextIndex)].replacementText = input.value;
      });
    });
  };

  const scanSiteText = async () => {
    const entries = new Map();
    const frameDocument = document.getElementById('site-content-preview')?.contentDocument;
    [document, frameDocument].filter((page) => page?.body).forEach((page) => {
      [page.title, page.querySelector('meta[name="description"]')?.content].forEach((sourceValue) => {
        const sourceText = getVisibleTextKey(sourceValue);
        if (sourceText.length > 1 && sourceText.length <= 500 && !entries.has(sourceText)) {
          entries.set(sourceText, { sourceText, replacementText: state.siteContent[sourceText] ?? sourceText });
        }
      });
      const walker = page.createTreeWalker(page.body, NodeFilter.SHOW_TEXT);
      let node;
      while ((node = walker.nextNode())) {
        if (node.parentElement?.closest('script,style,noscript,iframe,#admin-content,.game-card,.product-card,#selected-product,#order-result,#admin-order-table,#admin-product-table,#admin-voucher-table,#admin-category-list,#admin-latest-orders')) continue;
        const sourceText = getVisibleTextKey(node.nodeValue);
        if (sourceText.length < 2 || sourceText.length > 500) continue;
        if (!entries.has(sourceText)) entries.set(sourceText, { sourceText, replacementText: state.siteContent[sourceText] ?? sourceText });
      }
      page.querySelectorAll('[placeholder],[title],[aria-label],[alt]').forEach((element) => {
        if (element.closest('#admin-content,iframe')) return;
        ['placeholder', 'title', 'aria-label', 'alt'].forEach((attribute) => {
          const sourceText = getVisibleTextKey(element.getAttribute(attribute));
          if (sourceText.length > 1 && sourceText.length <= 500 && !entries.has(sourceText)) {
            entries.set(sourceText, { sourceText, replacementText: state.siteContent[sourceText] ?? sourceText });
          }
        });
      });
    });
    siteTextEntries = [...entries.values()].sort((a, b) => a.sourceText.localeCompare(b.sourceText, 'id'));
    renderSiteTextEntries(document.getElementById('site-text-search')?.value || '');
  };

  const renderHeroBannerUrlList = (urls) => {
    const container = document.getElementById('hero-banner-url-list');
    if (!container) return;
    container.replaceChildren(...urls.map((url, index) => {
      const row = document.createElement('div');
      row.className = 'hero-banner-url-row';
      const label = document.createElement('label');
      label.textContent = `Banner ${index + 1} URL`;
      const input = document.createElement('input');
      input.className = 'input';
      input.type = 'url';
      input.placeholder = 'https://...';
      input.value = url;
      input.dataset.heroBannerUrl = '';
      label.append(input);
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'button button-danger button-small';
      remove.textContent = 'Hapus';
      remove.setAttribute('aria-label', `Hapus banner ${index + 1}`);
      remove.addEventListener('click', () => {
        const remaining = [...container.querySelectorAll('[data-hero-banner-url]')]
          .map((field) => field.value.trim());
        remaining.splice(index, 1);
        renderHeroBannerUrlList(remaining);
      });
      row.append(label, remove);
      return row;
    }));
  };

  const loadAdminSiteContent = async () => {
    const [content, settings] = await Promise.all([
      fetchJson(`${API_BASE}/site-content`),
      fetchJson(`${API_BASE}/site-settings`)
    ]);
    state.siteContent = content.items || {};
    applySiteSettings(settings.items || {});
    document.getElementById('brand-logo-url').value = state.siteSettings.brand_logo_url || '';
    renderHeroBannerUrlList(getHeroBannerUrls(state.siteSettings));
    document.getElementById('about-banner-url').value = state.siteSettings.about_banner_url || '';
    let contacts = [];
    try {
      contacts = JSON.parse(state.siteSettings.contact_links || '[]');
    } catch (error) {
      console.error('Contact links setting is invalid:', error);
    }
    renderAdminContactLinks(Array.isArray(contacts) ? contacts : []);
    const maintenanceMode = document.getElementById('maintenance-mode');
    const maintenanceMessage = document.getElementById('maintenance-message');
    if (maintenanceMode) maintenanceMode.value = state.siteSettings.maintenance_mode || 'off';
    if (maintenanceMessage) maintenanceMessage.value = state.siteSettings.maintenance_message || '';
    const adminFeeAmount = document.getElementById('admin-fee-amount');
    if (adminFeeAmount) adminFeeAmount.value = state.siteSettings.admin_fee || '1500';
    const frame = document.getElementById('site-content-preview');
    await Promise.all(frame ? [frame].map((item) => item.contentDocument?.readyState === 'complete'
      ? Promise.resolve()
      : new Promise((resolve) => item.addEventListener('load', resolve, { once: true }))) : []);
    window.setTimeout(scanSiteText, 900);
  };

  const renderAdminContactLinks = (contacts) => {
    const container = document.getElementById('admin-contact-links');
    if (!container) return;
    container.innerHTML = contacts.map((contact) => `
      <div class="admin-contact-row">
        <label>Jenis<select class="select" data-contact-type>
          <option value="whatsapp" ${contact.type === 'whatsapp' ? 'selected' : ''}>WhatsApp</option>
          <option value="email" ${contact.type === 'email' ? 'selected' : ''}>Email</option>
          <option value="instagram" ${contact.type === 'instagram' ? 'selected' : ''}>Instagram</option>
        </select></label>
        <label>Nama tampilan<input class="input" data-contact-label maxlength="60" required value="${escapeHtml(contact.label || '')}" placeholder="Contoh: WhatsApp toko" /></label>
        <label>Nomor / alamat / username<input class="input" data-contact-value maxlength="180" required value="${escapeHtml(contact.type === 'whatsapp' ? `+${String(contact.value || '').replace(/\D/g, '')}` : contact.value || '')}" placeholder="${contact.type === 'whatsapp' ? '+6281234567890' : contact.type === 'email' ? 'email@contoh.com' : 'username'}" /></label>
        <button class="button button-danger button-small" type="button" data-remove-contact aria-label="Hapus kontak">Hapus</button>
      </div>
    `).join('') || '<div class="empty-state">Belum ada kontak. Tambahkan WhatsApp, email, atau Instagram.</div>';
  };

  const collectAdminContactLinks = () => [...document.querySelectorAll('#admin-contact-links .admin-contact-row')].map((row) => ({
    type: row.querySelector('[data-contact-type]').value,
    label: row.querySelector('[data-contact-label]').value.trim(),
    value: row.querySelector('[data-contact-value]').value.trim()
  }));

  const loadAdminContactMessages = async () => {
    const table = document.getElementById('admin-contact-message-table');
    if (!table) return;
    const result = await fetchJson(`${API_BASE}/admin/contact-messages`);
    const items = result.items || [];
    table.innerHTML = items.length ? items.map((item) => `
      <tr>
        <td>${new Date(item.created_at).toLocaleString('id-ID')}</td>
        <td><strong>${escapeHtml(item.name)}</strong></td>
        <td><a href="mailto:${escapeHtml(item.email)}">${escapeHtml(item.email)}</a></td>
        <td class="contact-message-cell">${escapeHtml(item.message)}</td>
        <td><button class="button button-danger button-small" type="button" data-delete-contact-message="${escapeHtml(item.id)}">Hapus</button></td>
      </tr>
    `).join('') : '<tr><td colspan="5"><div class="empty-state">Belum ada pesan kritik atau saran.</div></td></tr>';
    table.querySelectorAll('[data-delete-contact-message]').forEach((button) => button.addEventListener('click', async () => {
      if (!confirm('Hapus pesan ini secara permanen?')) return;
      button.disabled = true;
      try {
        await fetchJson(`${API_BASE}/admin/contact-messages/${encodeURIComponent(button.dataset.deleteContactMessage)}`, { method: 'DELETE' });
        setFeatureFeedback('contact-messages-feedback', 'Pesan berhasil dihapus.', true);
        await loadAdminContactMessages();
      } catch (error) {
        setFeatureFeedback('contact-messages-feedback', getErrorMessage(error, 'Gagal menghapus pesan.'));
        button.disabled = false;
      }
    }));
  };

  const loadAdminCustomers = async () => {
    const table = document.getElementById('admin-customer-table');
    if (!table) return;
    const result = await fetchJson(`${API_BASE}/admin/customers`);
    const customers = result.items || [];
    table.innerHTML = customers.length ? customers.map((customer) => `
      <tr>
        <td>${escapeHtml(customer.name || 'Pelanggan')}</td>
        <td>${escapeHtml(customer.email || '-')}</td>
        <td>${customer.createdAt ? new Date(customer.createdAt).toLocaleString('id-ID') : '-'}</td>
        <td>${customer.isActive ? 'Aktif' : 'Nonaktif'}</td>
        <td><button class="button ${customer.isActive ? 'button-danger' : 'button-glass'} button-small"
          type="button" data-customer-id="${escapeHtml(customer.id)}" data-customer-active="${!customer.isActive}">
          ${customer.isActive ? 'Nonaktifkan' : 'Aktifkan'}
        </button></td>
      </tr>
    `).join('') : '<tr><td colspan="5"><div class="empty-state">Belum ada akun pelanggan.</div></td></tr>';
    table.querySelectorAll('[data-customer-id]').forEach((button) => button.addEventListener('click', async () => {
      const makeActive = button.dataset.customerActive === 'true';
      button.disabled = true;
      try {
        const result = await fetchJson(`${API_BASE}/admin/customers/${encodeURIComponent(button.dataset.customerId)}/active`, {
          method: 'PATCH',
          body: JSON.stringify({ isActive: makeActive })
        });
        setFeatureFeedback('customer-admin-feedback', result.message, true);
        await loadAdminCustomers();
      } catch (error) {
        setFeatureFeedback('customer-admin-feedback', getErrorMessage(error, 'Gagal memperbarui status akun.'));
        button.disabled = false;
      }
    }));
  };

  const loadAdminFeatures = async () => {
    const loadersByPage = {
      products: [
        [loadAdminProducts, 'product-feedback'],
        [loadAdminCategories, 'category-feedback'],
        [loadAdminGallery, 'gallery-feedback'],
        [loadAdminSiteContent, 'site-content-feedback']
      ],
      categories: [[loadAdminCategories, 'category-feedback']],
      payments: [[loadAdminPaymentMethods, 'payment-method-feedback']],
      fee: [[loadAdminSiteContent, 'admin-fee-feedback']],
      maintenance: [[loadAdminSiteContent, 'maintenance-feedback']],
      vouchers: [[loadAdminVouchers, 'voucher-feedback']],
      customers: [[loadAdminCustomers, 'customer-admin-feedback']],
      contacts: [
        [loadAdminSiteContent, 'contact-links-feedback'],
        [loadAdminContactMessages, 'contact-messages-feedback']
      ],
      content: [[loadAdminSiteContent, 'site-content-feedback']]
    };
    await Promise.all((loadersByPage[adminPage] || []).map(async ([loader, feedbackId]) => {
      try {
        await loader();
      } catch (error) {
        setFeatureFeedback(feedbackId, getErrorMessage(error, 'Gagal memuat fitur admin.'));
      }
    }));
  };

  const resetProductForm = () => {
    document.getElementById('admin-product-form').reset();
    document.getElementById('product-original-id').value = '';
    document.getElementById('product-id').disabled = false;
    document.getElementById('product-active').checked = true;
    renderProductVariants();
    document.getElementById('save-product-button').textContent = 'Simpan produk';
  };

  document.getElementById('add-product-variant')?.addEventListener('click', () => {
    const list = document.getElementById('product-variant-list');
    const variants = [...list.querySelectorAll('.product-variant-row')].map((row) => ({
      key: row.querySelector('[data-variant-key]').value,
      label: row.querySelector('[data-variant-label]').value,
      price: row.querySelector('[data-variant-price]').value
    }));
    variants.push({ key: '', label: '', price: '' });
    renderProductVariants(variants);
    list.lastElementChild?.querySelector('[data-variant-label]')?.focus();
  });
  document.getElementById('product-variant-list')?.addEventListener('click', (event) => {
    const button = event.target.closest('[data-remove-variant]');
    if (!button) return;
    const row = button.closest('.product-variant-row');
    const list = document.getElementById('product-variant-list');
    if (list.querySelectorAll('.product-variant-row').length === 1) {
      setFeatureFeedback('product-feedback', 'Produk harus memiliki minimal satu nominal.');
      return;
    }
    row.remove();
  });

  document.getElementById('admin-product-form')?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const originalId = document.getElementById('product-original-id').value;
    const variants = collectProductVariants();
    if (!variants) return;
    const payload = {
      id: document.getElementById('product-id').value.trim(),
      name: document.getElementById('product-name').value.trim(),
      category: document.getElementById('product-category').value.trim(),
      description: document.getElementById('product-description').value.trim(),
      logo: document.getElementById('product-logo').value.trim(),
      banner: document.getElementById('product-banner').value.trim(),
      status: document.getElementById('product-status').value,
      isActive: document.getElementById('product-active').checked,
      variants,
      featured: document.getElementById('product-featured').checked,
      bestseller: document.getElementById('product-bestseller').checked
    };
    const button = document.getElementById('save-product-button');
    button.disabled = true;
    try {
      const logoFile = document.getElementById('product-logo-file').files[0];
      const bannerFile = document.getElementById('product-banner-file').files[0];
      if (logoFile) payload.logo = await uploadImageFile(logoFile);
      if (bannerFile) payload.banner = await uploadImageFile(bannerFile);
      const url = originalId ? `${API_BASE}/admin/games/${encodeURIComponent(originalId)}` : `${API_BASE}/admin/games`;
      await fetchJson(url, { method: originalId ? 'PUT' : 'POST', body: JSON.stringify(payload) });
      setFeatureFeedback('product-feedback', 'Produk berhasil disimpan.', true);
      resetProductForm();
      await Promise.all([loadAdminProducts(), loadAdminCategories()]);
    } catch (error) {
      setFeatureFeedback('product-feedback', getErrorMessage(error, 'Gagal menyimpan produk.'));
    } finally {
      button.disabled = false;
    }
  });
  document.getElementById('reset-product-form')?.addEventListener('click', resetProductForm);

  document.getElementById('gallery-upload-form')?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const file = document.getElementById('gallery-image').files[0];
    if (!file) return;
    const button = form.querySelector('button[type="submit"]');
    button.disabled = true;
    try {
      await uploadImageFile(file);
      form.reset();
      setFeatureFeedback('gallery-feedback', 'Gambar berhasil diunggah ke galeri.', true);
      await loadAdminGallery();
    } catch (error) {
      setFeatureFeedback('gallery-feedback', getErrorMessage(error, 'Gagal mengunggah gambar.'));
    } finally {
      button.disabled = false;
    }
  });

  const resetPaymentMethodForm = () => {
    document.getElementById('payment-method-form').reset();
    document.getElementById('payment-method-original-id').value = '';
    document.getElementById('payment-method-order').value = '0';
    document.getElementById('payment-method-active').checked = true;
    document.getElementById('save-payment-method').textContent = 'Simpan metode';
  };
  document.getElementById('reset-payment-method')?.addEventListener('click', resetPaymentMethodForm);
  document.getElementById('payment-method-form')?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const originalId = document.getElementById('payment-method-original-id').value;
    const button = document.getElementById('save-payment-method');
    button.disabled = true;
    try {
      let imageUrl = document.getElementById('payment-method-image').value.trim();
      const imageFile = document.getElementById('payment-method-image-file').files[0];
      if (imageFile) imageUrl = await uploadImageFile(imageFile);
      const payload = {
        name: document.getElementById('payment-method-name').value.trim(),
        instructions: document.getElementById('payment-method-instructions').value.trim(),
        imageUrl,
        sortOrder: Number(document.getElementById('payment-method-order').value),
        active: document.getElementById('payment-method-active').checked
      };
      const endpoint = originalId
        ? `${API_BASE}/admin/payment-methods/${encodeURIComponent(originalId)}`
        : `${API_BASE}/admin/payment-methods`;
      const result = await fetchJson(endpoint, { method: originalId ? 'PUT' : 'POST', body: JSON.stringify(payload) });
      setFeatureFeedback('payment-method-feedback', result.message, true);
      resetPaymentMethodForm();
      await Promise.all([loadAdminPaymentMethods(), loadPublicPaymentMethods()]);
    } catch (error) {
      setFeatureFeedback('payment-method-feedback', getErrorMessage(error, 'Gagal menyimpan metode pembayaran.'));
    } finally {
      button.disabled = false;
    }
  });

  document.getElementById('admin-password-form')?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const currentPassword = document.getElementById('admin-current-password').value;
    const newPassword = document.getElementById('admin-new-password').value;
    const confirmPassword = document.getElementById('admin-confirm-password').value;
    if (newPassword !== confirmPassword) {
      setFeatureFeedback('admin-password-feedback', 'Konfirmasi kata sandi baru tidak sama.');
      return;
    }
    const button = form.querySelector('button[type="submit"]');
    button.disabled = true;
    try {
      const result = await fetchJson(`${API_BASE}/admin/change-password`, {
        method: 'POST',
        body: JSON.stringify({ currentPassword, newPassword })
      });
      localStorage.setItem('adminSessionToken', result.token);
      localStorage.setItem('adminUsername', result.username);
      form.reset();
      setFeatureFeedback('admin-password-feedback', result.message, true);
    } catch (error) {
      setFeatureFeedback('admin-password-feedback', getErrorMessage(error, 'Gagal mengubah kata sandi.'));
    } finally {
      button.disabled = false;
    }
  });

  document.getElementById('category-form')?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    try {
      await fetchJson(`${API_BASE}/admin/categories`, {
        method: 'POST',
        body: JSON.stringify({ name: document.getElementById('new-category-name').value.trim() })
      });
      form.reset();
      setFeatureFeedback('category-feedback', 'Kategori berhasil ditambahkan.', true);
      await loadAdminCategories();
    } catch (error) {
      setFeatureFeedback('category-feedback', getErrorMessage(error, 'Gagal menambahkan kategori.'));
    }
  });

  document.getElementById('add-hero-banner-url')?.addEventListener('click', () => {
    const inputs = [...document.querySelectorAll('[data-hero-banner-url]')];
    if (inputs.length >= 10) {
      setFeatureFeedback('hero-banner-feedback', 'Maksimal 10 banner dapat disimpan.');
      return;
    }
    renderHeroBannerUrlList([...inputs.map((input) => input.value), '']);
    document.querySelector('#hero-banner-url-list .hero-banner-url-row:last-child input')?.focus();
  });
  document.getElementById('hero-banner-form')?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const button = form.querySelector('button[type="submit"]');
    button.disabled = true;
    try {
      const heroBannerUrls = [...document.querySelectorAll('[data-hero-banner-url]')]
        .map((input) => input.value.trim()).filter(Boolean);
      const files = [...document.getElementById('hero-banner-files').files];
      if (heroBannerUrls.length + files.length > 10) throw new Error('Maksimal 10 banner dapat disimpan.');
      for (const file of files) heroBannerUrls.push(await uploadImageFile(file));
      const result = await fetchJson(`${API_BASE}/admin/site-settings`, {
        method: 'PATCH',
        body: JSON.stringify({ heroBannerUrls })
      });
      setFeatureFeedback('hero-banner-feedback', result.message, true);
      state.siteSettings.hero_banner_urls = JSON.stringify(result.item.heroBannerUrls || heroBannerUrls);
      state.siteSettings.hero_banner_url = result.item.heroBannerUrl || heroBannerUrls[0] || '';
      applySiteSettings(state.siteSettings);
      form.reset();
      renderHeroBannerUrlList(heroBannerUrls);
    } catch (error) {
      setFeatureFeedback('hero-banner-feedback', getErrorMessage(error, 'Gagal memperbarui banner utama.'));
    } finally {
      button.disabled = false;
    }
  });

  document.getElementById('about-banner-form')?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const button = form.querySelector('button[type="submit"]');
    button.disabled = true;
    try {
      let aboutBannerUrl = document.getElementById('about-banner-url').value.trim();
      const file = document.getElementById('about-banner-file').files[0];
      if (file) aboutBannerUrl = await uploadImageFile(file);
      const result = await fetchJson(`${API_BASE}/admin/site-settings`, {
        method: 'PATCH',
        body: JSON.stringify({ aboutBannerUrl })
      });
      state.siteSettings.about_banner_url = aboutBannerUrl;
      applySiteSettings(state.siteSettings);
      setFeatureFeedback('about-banner-feedback', result.message, true);
      form.reset();
      document.getElementById('about-banner-url').value = aboutBannerUrl;
    } catch (error) {
      setFeatureFeedback('about-banner-feedback', getErrorMessage(error, 'Gagal memperbarui gambar bagian Tentang.'));
    } finally {
      button.disabled = false;
    }
  });

  document.getElementById('site-identity-form')?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const button = form.querySelector('button[type="submit"]');
    button.disabled = true;
    try {
      let brandLogoUrl = document.getElementById('brand-logo-url').value.trim();
      const file = document.getElementById('brand-logo-file').files[0];
      if (file) brandLogoUrl = await uploadImageFile(file);
      const result = await fetchJson(`${API_BASE}/admin/site-settings`, {
        method: 'PATCH',
        body: JSON.stringify({ brandLogoUrl })
      });
      setFeatureFeedback('brand-logo-feedback', result.message, true);
      state.siteSettings.brand_logo_url = brandLogoUrl;
      applySiteSettings(state.siteSettings);
      form.reset();
      document.getElementById('brand-logo-url').value = brandLogoUrl;
    } catch (error) {
      setFeatureFeedback('brand-logo-feedback', getErrorMessage(error, 'Gagal memperbarui logo website.'));
    } finally {
      button.disabled = false;
    }
  });

  document.getElementById('add-contact-link')?.addEventListener('click', () => {
    const contacts = collectAdminContactLinks();
    contacts.push({ type: 'whatsapp', label: '', value: '' });
    renderAdminContactLinks(contacts);
    document.querySelector('#admin-contact-links .admin-contact-row:last-child [data-contact-label]')?.focus();
  });
  document.getElementById('admin-contact-links')?.addEventListener('click', (event) => {
    const button = event.target.closest('[data-remove-contact]');
    if (!button) return;
    button.closest('.admin-contact-row').remove();
    if (!document.querySelector('#admin-contact-links .admin-contact-row')) {
      document.getElementById('admin-contact-links').innerHTML = '<div class="empty-state">Belum ada kontak. Tambahkan WhatsApp, email, atau Instagram.</div>';
    }
  });
  document.getElementById('contact-links-form')?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const button = document.getElementById('save-contact-links');
    button.disabled = true;
    try {
      const contactLinks = collectAdminContactLinks();
      const result = await fetchJson(`${API_BASE}/admin/site-settings`, {
        method: 'PATCH',
        body: JSON.stringify({ contactLinks })
      });
      state.siteSettings.contact_links = JSON.stringify(result.item.contactLinks);
      renderPublicContacts(result.item.contactLinks);
      setFeatureFeedback('contact-links-feedback', result.message, true);
    } catch (error) {
      setFeatureFeedback('contact-links-feedback', getErrorMessage(error, 'Gagal menyimpan kontak.'));
    } finally {
      button.disabled = false;
    }
  });
  document.getElementById('refresh-contact-messages')?.addEventListener('click', async () => {
    const button = document.getElementById('refresh-contact-messages');
    button.disabled = true;
    try {
      await loadAdminContactMessages();
      setFeatureFeedback('contact-messages-feedback', 'Daftar pesan berhasil diperbarui.', true);
    } catch (error) {
      setFeatureFeedback('contact-messages-feedback', getErrorMessage(error, 'Gagal memuat pesan.'));
    } finally {
      button.disabled = false;
    }
  });

  document.getElementById('maintenance-form')?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const button = document.getElementById('save-maintenance-button');
    button.disabled = true;
    try {
      const result = await fetchJson(`${API_BASE}/admin/site-settings`, {
        method: 'PATCH',
        body: JSON.stringify({
          maintenanceMode: document.getElementById('maintenance-mode').value,
          maintenanceMessage: document.getElementById('maintenance-message').value.trim()
        })
      });

      setFeatureFeedback('maintenance-feedback', result.message || 'Status maintenance berhasil diperbarui.', true);
      if (result.item) applySiteSettings({ ...state.siteSettings, maintenance_mode: result.item.maintenanceMode, maintenance_message: result.item.maintenanceMessage });
    } catch (error) {
      setFeatureFeedback('maintenance-feedback', getErrorMessage(error, 'Gagal memperbarui status maintenance.'));
    } finally {
      button.disabled = false;
    }
  });

  document.getElementById('admin-fee-form')?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const button = document.getElementById('save-admin-fee');
    const adminFee = Number(document.getElementById('admin-fee-amount').value);
    if (!Number.isSafeInteger(adminFee) || adminFee < 0 || adminFee > 1000000) {
      setFeatureFeedback('admin-fee-feedback', 'Biaya admin harus berupa angka Rupiah dari 0 sampai 1.000.000.');
      return;
    }
    button.disabled = true;
    try {
      const result = await fetchJson(`${API_BASE}/admin/site-settings`, {
        method: 'PATCH',
        body: JSON.stringify({ adminFee })
      });
      state.siteSettings.admin_fee = String(result.item.adminFee);
      setFeatureFeedback('admin-fee-feedback', result.message, true);
      updateCheckoutSummary();
    } catch (error) {
      setFeatureFeedback('admin-fee-feedback', getErrorMessage(error, 'Gagal menyimpan biaya admin.'));
    } finally {
      button.disabled = false;
    }
  });

  const toLocalDateTimeInput = (value) => {
    if (!value) return '';
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return '';
    return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
  };
  const resetVoucherForm = () => {
    document.getElementById('voucher-form').reset();
    document.getElementById('voucher-original-code').value = '';
    document.getElementById('voucher-active').checked = true;
    document.getElementById('voucher-discount-value').max = '100';
    document.getElementById('save-voucher-button').textContent = 'Buat voucher';
  };
  document.getElementById('reset-voucher-form')?.addEventListener('click', resetVoucherForm);
  document.getElementById('voucher-discount-type')?.addEventListener('change', (event) => {
    document.getElementById('voucher-discount-value').max = event.target.value === 'percent' ? '100' : '';
  });
  document.getElementById('voucher-form')?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const originalCode = document.getElementById('voucher-original-code').value;
    const start = document.getElementById('voucher-starts-at').value;
    const expiry = document.getElementById('voucher-expires-at').value;
    const button = document.getElementById('save-voucher-button');
    button.disabled = true;
    try {
      const result = await fetchJson(originalCode
        ? `${API_BASE}/admin/vouchers/${encodeURIComponent(originalCode)}`
        : `${API_BASE}/admin/vouchers`, {
        method: originalCode ? 'PUT' : 'POST',
        body: JSON.stringify({
          code: document.getElementById('voucher-admin-code').value.trim().toUpperCase(),
          discountType: document.getElementById('voucher-discount-type').value,
          discountValue: Number(document.getElementById('voucher-discount-value').value),
          maxUses: document.getElementById('voucher-max-uses').value || null,
          startsAt: start ? new Date(start).toISOString() : null,
          expiresAt: expiry ? new Date(expiry).toISOString() : null,
          active: document.getElementById('voucher-active').checked,
          isPublic: document.getElementById('voucher-is-public').checked,
          audience: document.getElementById('voucher-audience').value
        })
      });
      resetVoucherForm();
      setFeatureFeedback('voucher-feedback', result.message || 'Voucher berhasil disimpan.', true);
      await loadAdminVouchers();
    } catch (error) {
      setFeatureFeedback('voucher-feedback', getErrorMessage(error, 'Gagal menyimpan voucher.'));
    } finally {
      button.disabled = false;
    }
  });

  document.getElementById('site-text-search')?.addEventListener('input', (event) => renderSiteTextEntries(event.target.value));
  document.getElementById('save-site-content')?.addEventListener('click', async (event) => {
    const button = event.currentTarget;
    const items = siteTextEntries
      .filter((entry) => entry.replacementText !== entry.sourceText || state.siteContent[entry.sourceText] !== undefined)
      .map((entry) => ({
        sourceText: entry.sourceText,
        replacementText: entry.replacementText === entry.sourceText ? '' : entry.replacementText
      }));
    button.disabled = true;
    try {
      const result = await fetchJson(`${API_BASE}/admin/content`, { method: 'PATCH', body: JSON.stringify({ items }) });
      state.siteContent = Object.fromEntries(items.filter((item) => item.replacementText).map((item) => [item.sourceText, item.replacementText]));
      await scanSiteText();
      setFeatureFeedback('site-content-feedback', result.message || 'Perubahan teks tersimpan.', true);
    } catch (error) {
      setFeatureFeedback('site-content-feedback', getErrorMessage(error, 'Gagal menyimpan teks website.'));
    } finally {
      button.disabled = false;
    }
  });

  document.getElementById('export-orders')?.addEventListener('click', () => {
    const headers = ['ID Pesanan', 'Tanggal', 'Pelanggan', 'Email', 'Telepon', 'Game', 'Nominal', 'Total', 'Status'];
    const rows = state.adminOrders.map((order) => [
      order.id, order.createdAt, order.customerName, order.customerEmail, order.customerPhone,
      order.gameName, order.variantName, order.totalAmount, order.status
    ]);
    const csv = [headers, ...rows].map((row) => row.map((value) => {
      const text = String(value ?? '');
      const safeText = /^[=+\-@]/.test(text) ? `'${text}` : text;
      return `"${safeText.replace(/"/g, '""')}"`;
    }).join(',')).join('\r\n');
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob(['\ufeff', csv], { type: 'text/csv;charset=utf-8' }));
    link.download = `pesanan-kris-diamond-${new Date().toISOString().slice(0, 10)}.csv`;
    link.click();
    URL.revokeObjectURL(link.href);
  });

  const refreshData = async () => {
    try {
      const result = await fetchJson(`${API_BASE}/admin/orders`);
      const orders = result.items || [];
      state.adminOrders = orders;
      showLoginError('');
      setFeatureFeedback('admin-push-feedback', '');
      loginForm.hidden = true;
      dashboard.hidden = false;
      mobileNavigation.hidden = false;
      const searchTerm = (document.getElementById('admin-order-search')?.value || '').trim().toLowerCase();
      const filteredOrders = orders.filter((order) =>
        `${order.id} ${order.customerName} ${order.customerPhone} ${order.gameName}`.toLowerCase().includes(searchTerm)
      );
      renderAdminOrders(filteredOrders);

      document.getElementById('stat-orders').textContent = orders.length;
      const pendingCount = orders.filter((x) => x.status === 'Menunggu Pembayaran' || x.status === 'Menunggu Verifikasi').length;
      document.getElementById('stat-pending').textContent = pendingCount;
      document.getElementById('stat-processed').textContent = orders.filter((x) => x.status === 'Pembayaran Berhasil' || x.status === 'Sedang Diproses').length;
      document.getElementById('stat-success').textContent = orders.filter((x) => x.status === 'Berhasil').length;
      document.getElementById('admin-pending-badge').textContent = pendingCount;
      document.getElementById('stat-revenue').textContent = formatRupiah(orders.reduce((total, order) => total + Number(order.totalAmount || 0), 0));
      renderLatestOrders(orders);
      drawRevenueChart(orders);
      await loadAdminFeatures();
      await registerAdminPushToken();
    } catch (error) {
      console.error('Admin fetch error:', error);
      if (!localStorage.getItem('adminSessionToken') || error.message.includes('Sesi admin tidak valid')) {
        localStorage.removeItem('adminSessionToken');
        localStorage.removeItem('adminUsername');
        loginForm.hidden = false;
        dashboard.hidden = true;
        mobileNavigation.hidden = true;
        mobileNavigation.open = false;
        setFeatureFeedback('admin-push-feedback', '');
        showLoginError(error.message);
      } else {
        loginForm.hidden = true;
        dashboard.hidden = false;
        mobileNavigation.hidden = false;
        setFeatureFeedback('admin-push-feedback', `Sesi admin tetap tersimpan, tetapi data gagal diperbarui: ${getErrorMessage(error, 'coba lagi sebentar.')}`);
      }
    }
  };
  const navigateAdminPage = async (page, updateHistory = true) => {
    if (!adminPages[page]) return;
    const targetPath = page === 'overview' ? '/admin' : `/admin/${page}`;
    if (updateHistory && window.location.pathname !== targetPath) {
      window.history.pushState({ adminPage: page }, '', targetPath);
    }
    renderAdminPage(page);
    if (mobileNavigation) mobileNavigation.open = false;
    if (!dashboard.hidden) await refreshData();
  };
  document.querySelectorAll('[data-admin-page-link]').forEach((link) => {
    link.addEventListener('click', (event) => {
      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      navigateAdminPage(link.dataset.adminPageLink);
    });
  });
  window.addEventListener('popstate', () => {
    const page = pageFromPath();
    navigateAdminPage(adminPages[page] ? page : 'overview', false);
  });
  const adminUsernameInput = document.getElementById('admin-username');
  const adminPasswordInput = document.getElementById('admin-password');
  const signIn = async (username, password) => {
    const result = await fetchJson(`${API_BASE}/admin/login`, {
      method: 'POST',
      body: JSON.stringify({ username, password })
    });
    localStorage.setItem('adminSessionToken', result.token);
    localStorage.setItem('adminUsername', result.username);
    await refreshData();
  };
  loginForm?.addEventListener('submit', async (event) => {
    event.preventDefault();
    showLoginError('');
    try {
      await signIn(adminUsernameInput.value, adminPasswordInput.value);
      loginForm.reset();
    } catch (error) {
      showLoginError(getErrorMessage(error, 'Gagal login admin.'));
    }
  });
  document.getElementById('refresh-admin-data')?.addEventListener('click', refreshData);
  document.getElementById('refresh-customers')?.addEventListener('click', async (event) => {
    const button = event.currentTarget;
    button.disabled = true;
    try {
      await loadAdminCustomers();
      setFeatureFeedback('customer-admin-feedback', 'Daftar pelanggan berhasil diperbarui.', true);
    } catch (error) {
      setFeatureFeedback('customer-admin-feedback', getErrorMessage(error, 'Gagal memuat akun pelanggan.'));
    } finally {
      button.disabled = false;
    }
  });
  document.getElementById('admin-top-search')?.addEventListener('input', (event) => {
    const orderSearch = document.getElementById('admin-order-search');
    if (!orderSearch) return;
    orderSearch.value = event.target.value;
    orderSearch.dispatchEvent(new Event('input', { bubbles: true }));
  });
  document.getElementById('admin-order-search')?.addEventListener('input', () => {
    if (!dashboard.hidden) {
      const searchTerm = document.getElementById('admin-order-search').value.trim().toLowerCase();
      const topSearch = document.getElementById('admin-top-search');
      if (topSearch && topSearch.value !== document.getElementById('admin-order-search').value) {
        topSearch.value = document.getElementById('admin-order-search').value;
      }
      renderAdminOrders(state.adminOrders.filter((order) =>
        `${order.id} ${order.customerName} ${order.customerPhone} ${order.gameName}`.toLowerCase().includes(searchTerm)
      ));
    }
  });
  document.getElementById('admin-logout')?.addEventListener('click', async () => {
    if (window.krisAdminAndroid === true && state.adminPushToken) {
      try {
        await fetchJson(`${API_BASE}/admin/push/devices`, {
          method: 'DELETE',
          body: JSON.stringify({ token: state.adminPushToken })
        });
      } catch (error) {
        console.error('Admin push device removal failed:', error);
      }
      state.registeredAdminPushToken = '';
    }
    localStorage.removeItem('adminSessionToken');
    localStorage.removeItem('adminUsername');
    loginForm.hidden = false;
    dashboard.hidden = true;
    mobileNavigation.hidden = true;
    mobileNavigation.open = false;
  });
  if (!new URLSearchParams(window.location.search).has('copy-scan')) {
    if (localStorage.getItem('adminSessionToken')) {
      await refreshData();
    } else {
      const legacyUsername = sessionStorage.getItem('adminUsername');
      const legacyPassword = sessionStorage.getItem('adminPassword');
      if (legacyUsername && legacyPassword) {
        sessionStorage.removeItem('adminUsername');
        sessionStorage.removeItem('adminPassword');
        try {
          await signIn(legacyUsername, legacyPassword);
        } catch (error) {
          showLoginError(getErrorMessage(error, 'Sesi login admin perlu diperbarui.'));
        }
      }
    }
  }
}

function setupHomePage() {
  setupCustomerAccountUI();
  setupCustomerPush();
  setupCatalogAutoRefresh();
  const adminDashboardLink = document.getElementById('admin-dashboard-link');
  if (adminDashboardLink && localStorage.getItem('adminSessionToken')) {
    fetchJson(`${API_BASE}/admin/session`)
      .then(() => {
        adminDashboardLink.hidden = false;
      })
      .catch((error) => {
        console.error('Admin session check failed:', error);
      });
  }
  const checkoutSubmitButton = document.querySelector('#checkout-form button[type="submit"]');
  if (checkoutSubmitButton) checkoutSubmitButton.disabled = true;
  document.getElementById('hero-banner-prev')?.addEventListener('click', () => showHeroBanner(state.heroBannerIndex - 1));
  document.getElementById('hero-banner-next')?.addEventListener('click', () => showHeroBanner(state.heroBannerIndex + 1));
  const requestedOrderId = new URLSearchParams(window.location.search).get('order_id');
  if (requestedOrderId) {
    const orderIdInput = document.getElementById('order-id-input');
    if (orderIdInput) {
      orderIdInput.value = requestedOrderId;
      getOrderResult(requestedOrderId);
    }
  }
  if (!new URLSearchParams(window.location.search).has('copy-scan')) {
    loadSiteContentOverrides();
  }

  const form = document.getElementById('checkout-form');
  if (form) form.addEventListener('submit', handleCheckoutSubmit);
  loadPublicPaymentMethods();
  document.addEventListener('submit', (event) => {
    if (event.target.id === 'payment-proof-form') handlePaymentProofSubmit(event);
  });

  const orderButton = document.getElementById('check-order-button');
  if (orderButton) {
    orderButton.addEventListener('click', () => getOrderResult(document.getElementById('order-id-input').value.trim()));
  }

  const openOrderCheckButton = document.getElementById('open-order-check');
  if (openOrderCheckButton) {
    openOrderCheckButton.addEventListener('click', () => {
      document.getElementById('order-id-input')?.focus();
      window.scrollTo({ top: document.body.scrollHeight, behavior: 'smooth' });
    });
  }

  const shopButton = document.getElementById('go-shop');
  if (shopButton) {
    shopButton.addEventListener('click', () => {
      document.getElementById('produk')?.scrollIntoView({ behavior: 'smooth' });
    });
  }

  document.getElementById('cta-shop')?.addEventListener('click', () => {
    document.getElementById('produk')?.scrollIntoView({ behavior: 'smooth' });
  });

  document.getElementById('cta-check-order')?.addEventListener('click', () => {
    document.getElementById('order-id-input')?.focus();
  });

  const searchInput = document.getElementById('search-input');
  const categoryFilter = document.getElementById('category-filter');
  const sortFilter = document.getElementById('sort-filter');
  const applyButton = document.getElementById('apply-filter');

  if (searchInput) {
    searchInput.addEventListener('input', renderCatalog);
  }

  if (applyButton) {
    applyButton.addEventListener('click', renderCatalog);
  }

  [categoryFilter, sortFilter].forEach((element) => {
    element?.addEventListener('change', renderCatalog);
  });

  const voucherInput = document.getElementById('voucher-code');
  let voucherValidationTimer;
  voucherInput?.addEventListener('input', () => {
    window.clearTimeout(voucherValidationTimer);
    voucherValidationTimer = window.setTimeout(updateCheckoutSummary, 250);
  });
  document.getElementById('payment-method')?.addEventListener('change', renderPaymentMethodPreview);

  const headerSearch = document.getElementById('header-search');
  const catalogSearch = document.getElementById('search-input');
  const syncSearch = (source, target) => {
    source?.addEventListener('input', () => {
      if (target) target.value = source.value;
      renderCatalog();
    });
  };
  syncSearch(headerSearch, catalogSearch);
  syncSearch(catalogSearch, headerSearch);

  const mobileMenuToggle = document.getElementById('mobile-menu-toggle');
  const mainNav = document.querySelector('.main-nav');
  mobileMenuToggle?.addEventListener('click', () => {
    if (!mainNav) return;
    const isOpen = mainNav.classList.toggle('open');
    mobileMenuToggle.setAttribute('aria-expanded', String(isOpen));
    mobileMenuToggle.setAttribute('aria-label', isOpen ? 'Tutup navigasi' : 'Buka navigasi');
  });
  mainNav?.querySelectorAll('a').forEach((link) => {
    link.addEventListener('click', () => {
      mainNav.classList.remove('open');
      mobileMenuToggle?.setAttribute('aria-expanded', 'false');
    });
  });

  document.getElementById('contact-form')?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const feedback = document.getElementById('contact-feedback');
    const submitButton = form.querySelector('button[type="submit"]');
    submitButton.disabled = true;
    feedback.hidden = true;
    feedback.classList.remove('success');
    try {
      const formData = new FormData(form);
      await fetchJson(`${API_BASE}/contact`, {
        method: 'POST',
        body: JSON.stringify({
          name: formData.get('name'),
          email: formData.get('email'),
          message: formData.get('message')
        })
      });
      feedback.textContent = 'Pesan berhasil dikirim. Tim kami akan segera menghubungi Anda.';
      feedback.classList.add('success');
      feedback.hidden = false;
      form.reset();
    } catch (error) {
      feedback.textContent = getErrorMessage(error, 'Pesan gagal dikirim. Silakan coba kembali.');
      feedback.hidden = false;
    } finally {
      submitButton.disabled = false;
    }
  });

}

function init() {
  const isCopyScan = new URLSearchParams(window.location.search).has('copy-scan');
  if (getPageMode() === 'admin') {
    if (!isCopyScan) loadSiteContentOverrides();
    initAdminPage();
  } else {
    setupHomePage();
    loadPublicVouchers();
    loadGames();
  }
}

document.addEventListener('DOMContentLoaded', init);
