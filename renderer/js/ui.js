/**
 * UI Components & Form Lifecycle Manager for Jewel Vault
 */

const UI = {
  activeItemState: null, // Temporary store for the item currently being added/edited

  escapeHtml(value) {
    if (value === undefined || value === null) return '';
    return String(value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  },

  debounce(func, delay = 250) {
    let timeoutId;
    return function (...args) {
      clearTimeout(timeoutId);
      timeoutId = setTimeout(() => {
        func.apply(this, args);
      }, delay);
    };
  },

  /**
   * Returns a numeric timestamp for an item, using createdAt ISO string first,
   * then falling back to the epoch suffix in the ID (e.g. "item_1720000000000").
   * Used by every sort-by-newest block across catalog, emerald, and stone.
   * @param {Object} item
   * @returns {number}
   */
  itemTimestamp(item) {
    if (item.createdAt) return new Date(item.createdAt).getTime();
    return Number(item.id?.split('_')[1] || 0);
  },

  /**
   * Formats a number as an Indian-locale rupee string following Indian numeric system.
   * e.g.  fmtINR(123456.7) → "₹1,23,456.70"
   * e.g.  fmtINR(1000000) → "₹10,00,000.00"
   * @param {number} n
   * @param {object} [options]
   * @returns {string}
   */
  fmtINR(n, options = {}) {
    const opts = { minimumFractionDigits: 2, maximumFractionDigits: 2, ...options };
    return '₹' + Number(n || 0).toLocaleString('en-IN', opts);
  },

  formatINR(n, options = {}) {
    return this.fmtINR(n, options);
  },

  formatIndianNumber(n, options = {}) {
    return Number(n || 0).toLocaleString('en-IN', options);
  },

  /**
   * Formats a weight number with the given decimal places (defaults to 2).
   * e.g.  fmtWt(3.5) → "3.50"
   * @param {number} n
   * @param {number} [decimals=2]
   * @returns {string}
   */
  fmtWt(n, decimals = 2) {
    return Number(n || 0).toFixed(decimals);
  },

  // Toast Notification
  showToast(message, isError = false) {
    const toast = document.getElementById('toast-alert');
    const msgEl = document.getElementById('toast-message');
    msgEl.textContent = message;

    if (isError) {
      toast.style.backgroundColor = '#d32f2f';
      toast.style.color = '#ffffff';
    } else {
      toast.style.backgroundColor = '#16161c';
      toast.style.color = '#ffffff';
    }
    toast.style.border = '1px solid rgba(212, 175, 55, 0.6)';
    toast.style.boxShadow = '0 8px 24px rgba(0, 0, 0, 0.4)';

    toast.classList.remove('hidden');

    // Play a gentle notification sound/vibration if supported
    if (window.navigator.vibrate) {
      window.navigator.vibrate(50);
    }

    setTimeout(() => {
      toast.classList.add('hidden');
    }, 3000);
  },

  // OS-Native confirmation dialog with high-contrast DOM fallback
  async confirm(message, callback, options = {}) {
    // 1. Desktop Tauri native macOS/Windows NSAlert sheet
    if (window.__TAURI__ && window.__TAURI__.core && typeof window.__TAURI__.core.invoke === 'function') {
      try {
        const confirmed = await window.__TAURI__.core.invoke('native_confirm', {
          title: options.title || 'Confirm Action',
          message: String(message || ''),
          confirmText: options.confirmText || 'Confirm',
          cancelText: options.cancelText || 'Cancel'
        });
        if (confirmed && callback) {
          callback();
        }
        return confirmed;
      } catch (err) {
        console.warn('Tauri native confirm fallback:', err);
      }
    }

    // 2. Mobile iOS native UIAlertController via Capacitor
    if (window.Capacitor && typeof window.Capacitor.isNativePlatform === 'function' && window.Capacitor.isNativePlatform()) {
      const plugin = window.Capacitor.Plugins && window.Capacitor.Plugins.NativeDialog;
      if (plugin && typeof plugin.confirm === 'function') {
        try {
          const res = await plugin.confirm({
            title: options.title || 'Confirm Action',
            message: String(message || ''),
            confirmText: options.confirmText || 'Confirm',
            cancelText: options.cancelText || 'Cancel',
            destructive: true
          });
          const confirmed = !!(res && res.confirmed);
          if (confirmed && callback) {
            callback();
          }
          return confirmed;
        } catch (err) {
          console.warn('Capacitor native confirm fallback:', err);
        }
      }
    }

    // 3. Fallback: High-contrast modal in DOM
    const modal = document.getElementById('modal-generic-confirm');
    if (!modal) {
      const confirmed = window.confirm ? window.confirm(message) : true;
      if (confirmed && callback) callback();
      return confirmed;
    }

    const titleEl = document.getElementById('generic-confirm-title') || modal.querySelector('.modal-header h3');
    if (titleEl) {
      titleEl.textContent = options.title || 'Confirm Action';
    }

    const msgEl = document.getElementById('generic-confirm-msg');
    if (msgEl) {
      msgEl.textContent = message;
    }

    // Explicitly bind all buttons using onclick to overwrite any existing handlers and ensure they work
    const btnCancel = modal.querySelector('.btn-secondary');
    const btnConfirm = modal.querySelector('.btn-danger');
    const btnClose = modal.querySelector('.btn-close');

    if (btnConfirm) {
      btnConfirm.textContent = options.confirmText || 'Confirm';
    }
    if (btnCancel) {
      btnCancel.textContent = options.cancelText || 'Cancel';
    }

    const closeAndCleanup = () => {
      this.closeModal('modal-generic-confirm');
    };

    if (btnCancel) {
      btnCancel.onclick = closeAndCleanup;
    }

    if (btnClose) {
      btnClose.onclick = closeAndCleanup;
    }

    if (btnConfirm) {
      btnConfirm.onclick = () => {
        closeAndCleanup();
        setTimeout(() => {
          if (callback) callback();
        }, 50);
      };
    }

    this.openModal('modal-generic-confirm');
  },

  // OS-Native alert dialog with toast / window fallback
  async alert(message, options = {}) {
    // 1. Desktop Tauri native alert
    if (window.__TAURI__ && window.__TAURI__.core && typeof window.__TAURI__.core.invoke === 'function') {
      try {
        await window.__TAURI__.core.invoke('native_alert', {
          title: options.title || 'Jewel Vault',
          message: String(message || '')
        });
        return;
      } catch (err) {
        console.warn('Tauri native alert fallback:', err);
      }
    }

    // 2. Mobile iOS native UIAlertController via Capacitor
    if (window.Capacitor && typeof window.Capacitor.isNativePlatform === 'function' && window.Capacitor.isNativePlatform()) {
      const plugin = window.Capacitor.Plugins && window.Capacitor.Plugins.NativeDialog;
      if (plugin && typeof plugin.alert === 'function') {
        try {
          await plugin.alert({
            title: options.title || 'Jewel Vault',
            message: String(message || ''),
            buttonText: options.buttonText || 'OK'
          });
          return;
        } catch (err) {
          console.warn('Capacitor native alert fallback:', err);
        }
      }
    }

    // 3. Fallback: Toast or window.alert
    if (window.alert) {
      window.alert(message);
    } else {
      this.showToast(message);
    }
  },

  // OS-Native prompt dialog with high-contrast DOM fallback
  async prompt(title, message, defaultValue = '', callback) {
    // 1. Desktop Tauri native macOS prompt via osascript
    if (window.__TAURI__ && window.__TAURI__.core && typeof window.__TAURI__.core.invoke === 'function') {
      try {
        const val = await window.__TAURI__.core.invoke('native_prompt', {
          title: title || 'Input Required',
          message: message || '',
          defaultValue: defaultValue || ''
        });
        if (val !== null && val !== undefined) {
          if (callback) callback(val);
          return val;
        }
        return null;
      } catch (err) {
        console.warn('Tauri native prompt fallback:', err);
      }
    }

    // 2. Mobile iOS native UIAlertController text input via Capacitor
    if (window.Capacitor && typeof window.Capacitor.isNativePlatform === 'function' && window.Capacitor.isNativePlatform()) {
      const plugin = window.Capacitor.Plugins && window.Capacitor.Plugins.NativeDialog;
      if (plugin && typeof plugin.prompt === 'function') {
        try {
          const res = await plugin.prompt({
            title: title || 'Input Required',
            message: message || '',
            defaultValue: defaultValue || '',
            confirmText: 'OK',
            cancelText: 'Cancel'
          });
          if (res && !res.cancelled && res.value !== null && res.value !== undefined) {
            if (callback) callback(res.value);
            return res.value;
          }
          return null;
        } catch (err) {
          console.warn('Capacitor native prompt fallback:', err);
        }
      }
    }

    // 3. Fallback: High-contrast modal in DOM
    return new Promise((resolve) => {
      const modal = document.getElementById('modal-generic-prompt');
      if (!modal) {
        const res = window.prompt ? window.prompt(message, defaultValue) : defaultValue;
        if (res !== null && callback) callback(res);
        resolve(res);
        return;
      }

      const titleEl = document.getElementById('generic-prompt-title');
      if (titleEl) titleEl.textContent = title || 'Input Required';

      const msgEl = document.getElementById('generic-prompt-msg');
      if (msgEl) msgEl.textContent = message || '';

      const inputEl = document.getElementById('generic-prompt-input');
      if (inputEl) {
        inputEl.value = defaultValue || '';
      }

      const btnCancel = document.getElementById('btn-generic-prompt-cancel') || (typeof modal.querySelector === 'function' ? modal.querySelector('.btn-secondary') : null);
      const btnConfirm = document.getElementById('btn-generic-prompt-confirm') || (typeof modal.querySelector === 'function' ? modal.querySelector('.btn-primary') : null);
      const btnClose = typeof modal.querySelector === 'function' ? modal.querySelector('.btn-close') : null;

      // In headless test environments without full DOM body, resolve immediately
      if (typeof document === 'undefined' || !document.body || (!btnConfirm && (!modal.querySelector || !modal.querySelector('.btn-primary')))) {
        if (callback) callback(defaultValue);
        resolve(defaultValue);
        return;
      }

      const closeAndCleanup = () => {
        this.closeModal('modal-generic-prompt');
        resolve(null);
      };

      if (btnCancel) btnCancel.onclick = closeAndCleanup;
      if (btnClose) btnClose.onclick = closeAndCleanup;

      const handleConfirm = () => {
        const val = inputEl ? inputEl.value.trim() : '';
        this.closeModal('modal-generic-prompt');
        if (callback && val) {
          setTimeout(() => callback(val), 50);
        }
        resolve(val);
      };

      if (btnConfirm) btnConfirm.onclick = handleConfirm;

      if (inputEl) {
        inputEl.onkeydown = (e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            handleConfirm();
          } else if (e.key === 'Escape') {
            e.preventDefault();
            closeAndCleanup();
          }
        };
      }

      this.openModal('modal-generic-prompt');
      setTimeout(() => {
        if (inputEl) {
          inputEl.focus();
          inputEl.select();
        }
      }, 100);
    });
  },

  // Modal Lifecycles
  openModal(modalId) {
    const modal = document.getElementById(modalId);
    if (modal) {
      modal.classList.remove('hidden');
      if (document.body && document.body.classList) {
        document.body.classList.add('modal-open');
      }
      if (this.updateScrollToTop) {
        this.updateScrollToTop();
      }
    }
  },

  closeModal(modalId) {
    const modal = document.getElementById(modalId);
    if (modal) {
      modal.classList.add('hidden');
      const anyModalOpen = document.querySelector ? document.querySelector('.modal-overlay:not(.hidden), .mobile-menu-overlay:not(.hidden)') : null;
      if (!anyModalOpen) {
        if (document.body && document.body.classList) {
          document.body.classList.remove('modal-open');
        }
        if (typeof window !== 'undefined' && window.App && window.App.dirtyTabs && window.App.dirtyTabs.has(window.App.activeTab || 'tab-catalog')) {
          window.App.refreshAllDisplays();
        }
      }
      if (this.updateScrollToTop) {
        this.updateScrollToTop();
      }
    }
  },

  // Setup Modal Tab switching
  initModalTabs() {
    const tabs = document.querySelectorAll('.modal-tab-btn');
    tabs.forEach(tab => {
      tab.addEventListener('click', () => {
        const targetTab = tab.getAttribute('data-tab');

        // Deactivate all
        tabs.forEach(t => t.classList.remove('active'));
        document.querySelectorAll('.modal-tab-content').forEach(c => c.classList.remove('active', 'hidden'));
        document.querySelectorAll('.modal-tab-content').forEach(c => c.classList.add('hidden'));

        // Activate current
        tab.classList.add('active');
        const content = document.getElementById(targetTab);
        content.classList.remove('hidden');
        content.classList.add('active');
      });
    });
  },

  // Reset Tab focus to the first tab (General)
  resetModalTabs() {
    const tabs = document.querySelectorAll('.modal-tab-btn');
    tabs.forEach((tab, index) => {
      if (index === 0) {
        tab.classList.add('active');
      } else {
        tab.classList.remove('active');
      }
    });

    const contents = document.querySelectorAll('.modal-tab-content');
    contents.forEach((content, index) => {
      if (index === 0) {
        content.classList.remove('hidden');
        content.classList.add('active');
      } else {
        content.classList.remove('active');
        content.classList.add('hidden');
      }
    });
  },

  /**
   * Native iOS Swipe-Down to Dismiss for bottom sheets on mobile
   */
  initBottomSheetSwipeGestures() {
    const modalCards = document.querySelectorAll('.modal-card');
    modalCards.forEach(card => {
      const header = card.querySelector('.modal-header') || card;
      let startY = 0;
      let currentTranslateY = 0;
      let isDragging = false;

      header.addEventListener('touchstart', (e) => {
        if (window.innerWidth > 768) return;
        if (e.target.closest('button, select, input, a, .btn-close')) return;
        startY = e.touches[0].clientY;
        currentTranslateY = 0;
        isDragging = true;
        card.style.transition = 'none';
      }, { passive: true });

      header.addEventListener('touchmove', (e) => {
        if (!isDragging) return;
        const deltaY = e.touches[0].clientY - startY;
        if (deltaY > 0) {
          currentTranslateY = deltaY;
          card.style.transform = `translateY(${deltaY}px)`;
        }
      }, { passive: true });

      const finishDrag = () => {
        if (!isDragging) return;
        isDragging = false;
        card.style.transition = 'transform 0.22s cubic-bezier(0.16, 1, 0.3, 1)';
        if (currentTranslateY > 80) {
          const modalOverlay = card.closest('.modal-overlay');
          if (modalOverlay) {
            if (modalOverlay.id) {
              this.closeModal(modalOverlay.id);
            } else {
              modalOverlay.classList.add('hidden');
            }
            if (window.App && App.triggerHaptic) App.triggerHaptic('light');
          }
        }
        card.style.transform = '';
      };

      header.addEventListener('touchend', finishDrag);
      header.addEventListener('touchcancel', finishDrag);
    });
  },

  /**
   * Reads an uploaded image and compresses it using Canvas (max 1200px, 82% quality) to optimize memory and disk I/O.
   */
  processImageUpload(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = async (event) => {
        let rawBase64 = event.target.result;
        const filename = (file.name || '').toLowerCase();
        if (
          file.type === 'image/heic' ||
          file.type === 'image/heif' ||
          filename.endsWith('.heic') ||
          filename.endsWith('.heif') ||
          rawBase64.startsWith('data:image/heic') ||
          rawBase64.startsWith('data:image/heif') ||
          rawBase64.startsWith('data:application/octet-stream')
        ) {
          try {
            if (window.__TAURI__ && window.__TAURI__.core) {
              rawBase64 = await window.__TAURI__.core.invoke('convert_heic_to_jpeg', { base64Heic: rawBase64 });
            }
          } catch (e) {
            console.warn("HEIC conversion via Tauri failed:", e);
          }
        }
        this.compressBase64Image(rawBase64, 1200, 0.82)
          .then(compressed => resolve(compressed))
          .catch(() => resolve(rawBase64));
      };
      reader.onerror = () => reject(new Error("Failed to read image file."));
      reader.readAsDataURL(file);
    });
  },

  /**
   * Helper to compress base64 image strings to limit maximum payload size
   */
  compressBase64Image(base64Str, maxDim = 1200, quality = 0.82) {
    if (!base64Str || typeof base64Str !== 'string' || !base64Str.startsWith('data:image/')) {
      return Promise.resolve(base64Str || null);
    }
    if (base64Str.length < 400000) {
      return Promise.resolve(base64Str);
    }
    return new Promise((resolve) => {
      let resolved = false;
      const timeoutId = setTimeout(() => {
        if (!resolved) {
          resolved = true;
          resolve(base64Str);
        }
      }, 1000);

      const img = new Image();
      img.onload = () => {
        if (resolved) return;
        resolved = true;
        clearTimeout(timeoutId);
        try {
          let width = img.width || 1;
          let height = img.height || 1;
          if (width > maxDim || height > maxDim) {
            if (width > height) {
              height = Math.round((height * maxDim) / width);
              width = maxDim;
            } else {
              width = Math.round((width * maxDim) / height);
              height = maxDim;
            }
          }
          const canvas = document.createElement('canvas');
          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext('2d');
          ctx.drawImage(img, 0, 0, width, height);
          resolve(canvas.toDataURL('image/jpeg', quality));
        } catch (e) {
          resolve(base64Str);
        }
      };
      img.onerror = () => {
        if (resolved) return;
        resolved = true;
        clearTimeout(timeoutId);
        resolve(base64Str);
      };
      img.src = base64Str;
    });
  },

  /**
   * Initialize Image Uploader Handlers
   */
  initImageUploader() {
    // Initialize image editor controller
    if (window.ImageEditor) {
      ImageEditor.init();
    }

    const dropzone = document.getElementById('image-dropzone');
    const fileInput = document.getElementById('item-image-file');
    const previewContainer = document.getElementById('uploader-preview');
    const previewImg = document.getElementById('uploaded-img-el');
    const promptContainer = document.getElementById('uploader-prompt');
    const removeBtn = document.getElementById('btn-remove-image');

    // Prevent default drag/drop behaviors globally to stop browser from navigating/opening images
    window.addEventListener('dragover', (e) => e.preventDefault(), false);
    window.addEventListener('drop', (e) => e.preventDefault(), false);

    dropzone.addEventListener('click', (e) => {
      if (e.target !== removeBtn) {
        fileInput.click();
      }
    });

    ['dragenter', 'dragover'].forEach(eventName => {
      dropzone.addEventListener(eventName, (e) => {
        e.preventDefault();
        dropzone.classList.add('dragover');
      }, false);
    });

    ['dragleave', 'drop'].forEach(eventName => {
      dropzone.addEventListener(eventName, (e) => {
        e.preventDefault();
        dropzone.classList.remove('dragover');
      }, false);
    });

    dropzone.addEventListener('drop', async (e) => {
      const files = e.dataTransfer.files;
      if (files.length > 0) {
        await handleImageFile(files[0]);
      }
    });

    fileInput.addEventListener('change', async () => {
      if (fileInput.files.length > 0) {
        await handleImageFile(fileInput.files[0]);
      }
    });

    const editBtn = document.getElementById('btn-edit-jewelry-image');
    if (editBtn) {
      editBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        const currentBase64 = previewImg.src;
        if (currentBase64) {
          ImageEditor.open(currentBase64, (croppedBase64) => {
            previewImg.src = croppedBase64;
            UI.activeItemState.image = croppedBase64;
          });
        }
      });
    }

    removeBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      fileInput.value = '';
      previewImg.src = '';
      previewContainer.classList.add('hidden');
      promptContainer.classList.remove('hidden');
      UI.activeItemState.image = null;
    });

    const btnCamera = document.getElementById('btn-camera-capture');
    if (btnCamera) {
      btnCamera.addEventListener('click', async (e) => {
        e.stopPropagation();
        if (window.Capacitor?.isPluginAvailable('Camera')) {
          try {
            const photo = await window.Capacitor.Plugins.Camera.getPhoto({
              quality: 85,
              allowEditing: true,
              resultType: 'base64',
              source: 'CAMERA'
            });
            if (photo && photo.base64String) {
              const base64Data = `data:image/${photo.format || 'jpeg'};base64,${photo.base64String}`;
              previewImg.src = base64Data;
              promptContainer.classList.add('hidden');
              previewContainer.classList.remove('hidden');
              UI.activeItemState.image = base64Data;

              if (window.ImageEditor) {
                ImageEditor.open(base64Data, (croppedBase64) => {
                  previewImg.src = croppedBase64;
                  UI.activeItemState.image = croppedBase64;
                });
              }
            }
          } catch (err) {
            console.log("Capacitor camera error / user cancel:", err);
          }
        } else {
          // Desktop / Web fallback
          fileInput.click();
        }
      });
    }

    // Direct Clipboard Image Paste (Cmd+V / Ctrl+V)
    window.addEventListener('paste', async (e) => {
      const modal = document.getElementById('modal-jewelry-item');
      if (!modal || modal.classList.contains('hidden')) return;

      const items = e.clipboardData?.items;
      if (!items) return;

      for (let i = 0; i < items.length; i++) {
        if (items[i].type.indexOf('image') !== -1) {
          const file = items[i].getAsFile();
          if (file) {
            e.preventDefault();
            await handleImageFile(file);
            UI.showToast("📷 Image pasted from clipboard!");
            break;
          }
        }
      }
    });

    async function handleImageFile(file) {
      const filename = (file.name || '').toLowerCase();
      const isHeic = filename.endsWith('.heic') || filename.endsWith('.heif') || file.type === 'image/heic' || file.type === 'image/heif';
      if (!file.type.startsWith('image/') && !isHeic) {
        UI.showToast("Only image files are supported.", true);
        return;
      }
      try {
        const compressedBase64 = await UI.processImageUpload(file);
        previewImg.src = compressedBase64;
        promptContainer.classList.add('hidden');
        previewContainer.classList.remove('hidden');
        UI.activeItemState.image = compressedBase64;

        if (window.ImageEditor) {
          ImageEditor.open(compressedBase64, (croppedBase64) => {
            previewImg.src = croppedBase64;
            UI.activeItemState.image = croppedBase64;
          });
        }
      } catch (err) {
        UI.showToast(err.message, true);
      }
    }
  },

  /**
   * Metals Components UI Builders
   */
  createMetalPartRow(part = null) {
    const container = document.getElementById('metals-list-container');
    const mainKaratEl = document.getElementById('item-karat');
    const defaultKarat = mainKaratEl && Number(mainKaratEl.value) > 0 ? Number(mainKaratEl.value) : 18;
    const partData = part || { name: '', karat: defaultKarat, weight: '', wastage: null, directValue: '' };
    const partId = 'metal_' + Date.now() + '_' + Math.floor(Math.random() * 1000);
    const safePartName = this.escapeHtml(partData.name || '');
    const defaultWastage = document.getElementById('item-wastage') ? document.getElementById('item-wastage').value : '15.00';
    const displayWastage = (partData.wastage !== undefined && partData.wastage !== null) ? partData.wastage : defaultWastage;
    const directVal = (partData.directValue !== undefined && partData.directValue !== null && partData.directValue !== '')
      ? partData.directValue
      : ((partData.totalValue !== undefined && partData.totalValue !== null && partData.totalValue !== '') ? partData.totalValue : '');

    const row = document.createElement('div');
    row.className = 'metal-part-entry-card';
    row.id = partId;

    row.innerHTML = `
      <div class="input-group" style="margin-bottom:0;">
        <label>Part Name</label>
        <input type="text" class="metal-part-name" placeholder="e.g. Chain / Clasp" value="${safePartName}">
      </div>
      <div class="input-group" style="margin-bottom:0;">
        <label>Karat (KT)</label>
        <input type="number" class="metal-part-karat recalc-trigger" step="0.01" min="0" max="24" inputmode="decimal" placeholder="e.g. 18" value="${partData.karat || ''}">
      </div>
      <div class="input-group" style="margin-bottom:0;">
        <label>Weight (g)</label>
        <input type="number" class="metal-part-weight recalc-trigger" step="0.01" min="0" inputmode="decimal" placeholder="0.00" value="${partData.weight || ''}">
      </div>
      <div class="input-group" style="margin-bottom:0;">
        <label>Wastage (%)</label>
        <input type="number" class="metal-part-wastage recalc-trigger" step="0.01" min="0" inputmode="decimal" placeholder="15.00" value="${displayWastage}">
      </div>
      <div class="input-group" style="margin-bottom:0;">
        <label>Direct Value (₹) <span style="font-size:10px; font-weight:normal; color:var(--text-muted);">(Optional)</span></label>
        <input type="number" class="metal-part-direct-value recalc-trigger" step="0.01" min="0" inputmode="decimal" placeholder="e.g. 5000" value="${directVal}">
      </div>
      <div class="entry-card-btn-col">
        <button type="button" class="btn btn-danger btn-small btn-remove-part">&times;</button>
      </div>
    `;

    // Remove row event listener
    row.querySelector('.btn-remove-part').addEventListener('click', () => {
      row.remove();
      this.updateFormCalculations();
    });

    // Explicit, bomb-proof event bindings to trigger dynamic metal valuations
    const nameInput = row.querySelector('.metal-part-name');
    const karatSelect = row.querySelector('.metal-part-karat');
    const weightInput = row.querySelector('.metal-part-weight');
    const wastageInput = row.querySelector('.metal-part-wastage');
    const directValInput = row.querySelector('.metal-part-direct-value');

    const triggerRecalc = () => {
      this.updateFormCalculations();
    };

    karatSelect.addEventListener('change', triggerRecalc);
    karatSelect.addEventListener('input', triggerRecalc);
    karatSelect.addEventListener('keyup', triggerRecalc);

    weightInput.addEventListener('input', triggerRecalc);
    weightInput.addEventListener('change', triggerRecalc);
    weightInput.addEventListener('keyup', triggerRecalc);

    wastageInput.addEventListener('input', triggerRecalc);
    wastageInput.addEventListener('change', triggerRecalc);
    wastageInput.addEventListener('keyup', triggerRecalc);

    if (directValInput) {
      directValInput.addEventListener('input', triggerRecalc);
      directValInput.addEventListener('change', triggerRecalc);
      directValInput.addEventListener('keyup', triggerRecalc);
    }

    nameInput.addEventListener('input', triggerRecalc);

    container.appendChild(row);
    this.updateFormCalculations(); // Initial calculation
  },

  updatePartValuation(row) {
    this.updateFormCalculations();
  },

  /**
   * Colored Gemstone Components UI Builders
   */
  createStoneRow(stone = null) {
    const container = document.getElementById('stones-list-container');
    const stoneData = stone || { type: 'Emerald', shape: '', weight: '', ratePerCarat: '', totalValue: '', pieces: '' };
    const stoneId = 'stone_' + Date.now() + '_' + Math.floor(Math.random() * 1000);
    const rawType = stoneData.type || 'Emerald';
    const isOther = rawType === 'Other' || rawType === 'Other Stone' || (!['Emerald', 'Ruby', 'Sapphire', 'Diamond', 'Polki', 'Other Semi-Precious'].includes(rawType));
    const safeStoneType = this.escapeHtml(rawType);
    const safeStoneShape = this.escapeHtml(stoneData.shape || '');
    const safeStonePieces = this.escapeHtml(stoneData.pieces || '');
    const safeStoneWeight = this.escapeHtml(stoneData.weight || '');

    const card = document.createElement('div');
    card.className = 'stone-entry-card';
    card.id = stoneId;
    card.setAttribute('data-stone-type', rawType);

    const firstColHtml = isOther ? `
      <div class="input-group" style="margin-bottom:0;">
        <label>Stone Name & Shape</label>
        <div style="display: flex; gap: 6px;">
          <input type="text" class="stone-custom-type recalc-trigger" placeholder="Stone (e.g. Tanzanite)" value="${(rawType === 'Other' || rawType === 'Other Stone') ? '' : safeStoneType}" style="flex: 1.2;">
          <input type="text" class="stone-shape" placeholder="Shape (e.g. Oval)" value="${safeStoneShape}" style="flex: 1;">
        </div>
      </div>
    ` : `
      <div class="input-group" style="margin-bottom:0;">
        <label>${safeStoneType} - Shape/Cut</label>
        <input type="text" class="stone-shape" placeholder="e.g. Oval Mixed" value="${safeStoneShape}">
      </div>
    `;

    card.innerHTML = `
      ${firstColHtml}
      <div class="input-group" style="margin-bottom:0;">
        <label>Pieces</label>
        <input type="number" class="stone-pieces recalc-trigger" min="1" step="1" inputmode="numeric" placeholder="1" value="${safeStonePieces}">
      </div>
      <div class="input-group" style="margin-bottom:0;">
        <label>Weight (cts)</label>
        <input type="number" class="stone-weight recalc-trigger" step="0.01" min="0" inputmode="decimal" placeholder="0.00" value="${safeStoneWeight}">
      </div>
      <div class="input-group" style="margin-bottom:0;">
        <label>Rate / Carat (@/ct)</label>
        <input type="number" class="stone-rate recalc-trigger" step="0.01" min="0" inputmode="decimal" placeholder="0.00" value="${stoneData.ratePerCarat || ''}">
      </div>
      <div class="input-group" style="margin-bottom:0;">
        <label>Total Stone Value (₹)</label>
        <input type="number" class="stone-total-val" step="0.01" min="0" inputmode="decimal" placeholder="0.00" value="${stoneData.totalValue || ''}">
      </div>
      <div class="entry-card-btn-col" style="padding-bottom:0;">
        <span style="font-size:11px; color:var(--text-muted); cursor:pointer;" class="btn-remove-stone-card">&times; Erase</span>
      </div>
    `;

    // Wire up events
    const customTypeInput = card.querySelector('.stone-custom-type');
    const shapeInput = card.querySelector('.stone-shape');
    const piecesInput = card.querySelector('.stone-pieces');
    const weightInput = card.querySelector('.stone-weight');
    const rateInput = card.querySelector('.stone-rate');
    const totalInput = card.querySelector('.stone-total-val');

    if (customTypeInput) {
      customTypeInput.addEventListener('input', () => {
        const val = customTypeInput.value.trim() || 'Other Stone';
        card.setAttribute('data-stone-type', val);
        this.updateFormCalculations();
      });
    }

    if (shapeInput) {
      shapeInput.addEventListener('input', () => this.updateFormCalculations());
    }

    // Bidirectional Calculation: Changing weight or rate updates total
    [piecesInput, weightInput, rateInput].forEach(inp => {
      inp.addEventListener('input', () => {
        const wt = Number(weightInput.value || 0);
        const rt = Number(rateInput.value || 0);
        const computed = Calc.calculateStoneTotal(wt, rt);
        totalInput.value = computed > 0 ? computed : '';
        this.updateFormCalculations();
      });
    });

    // Bidirectional Calculation: Changing total value updates rate per carat
    totalInput.addEventListener('input', () => {
      const wt = Number(weightInput.value || 0);
      const tot = Number(totalInput.value || 0);
      const computedRate = Calc.calculateStoneRate(wt, tot);
      rateInput.value = computedRate > 0 ? computedRate : '';
      this.updateFormCalculations();
    });

    card.querySelector('.btn-remove-stone-card').addEventListener('click', () => {
      card.remove();
      this.updateFormCalculations();
    });

    container.appendChild(card);
  },

  initStoneSelectors() {
    const addBtns = document.querySelectorAll('.btn-add-stone');
    addBtns.forEach(btn => {
      btn.addEventListener('click', () => {
        const type = btn.getAttribute('data-stone');
        this.createStoneRow({ type: type });
        this.updateFormCalculations();
      });
    });
  },



  /**
   * Real-time form calculator
   */
  updateFormCalculations() {
    // Use global gold rate for Market Cost & Selling Price, and per-item mfg rate for Home Cost
    const globalRate = Number(DBManager.getSettings().goldRate24kt ? DBManager.getSettings().goldRate24kt.ratePerGram : 0);
    const itemRateEl = document.getElementById('item-gold-rate-24kt');
    const mfgGoldRate24kt = (itemRateEl && Number(itemRateEl.value) > 0) ? Number(itemRateEl.value) : globalRate;
    const mfgDate = document.getElementById('item-mfg-date')?.value || new Date().toISOString().split('T')[0];

    // Gathers items state on the fly
    const currentItem = {
      mfgDate: mfgDate,
      mfgGoldRate24kt: mfgGoldRate24kt,
      goldRateAtAddition: mfgGoldRate24kt,
      grossWeight: Number(document.getElementById('item-gross-weight')?.value || 0),
      karat: Number(document.getElementById('item-karat')?.value || 18),
      wastage: Number(document.getElementById('item-wastage')?.value || 0),
      labourCost: Number(document.getElementById('item-labour')?.value || 0),
      profitPercentage: Number(document.getElementById('item-profit-pct')?.value || 40),
      emeraldDiscountPercentage: Number(document.getElementById('item-emerald-discount-pct')?.value !== '' && document.getElementById('item-emerald-discount-pct') ? document.getElementById('item-emerald-discount-pct').value : 50),
      commission: {
        value: Number(document.getElementById('item-commission')?.value || 0),
        isManual: this.activeItemState && this.activeItemState.commission ? this.activeItemState.commission.isManual : false
      },
      metals: [],
      stones: [],
      diamondsPolki: []
    };

    // Additional Metals
    const metalRows = document.querySelectorAll('.metal-part-entry-card');
    metalRows.forEach(row => {
      const name = row.querySelector('.metal-part-name')?.value || 'Additional Part';
      const karatVal = Number(row.querySelector('.metal-part-karat')?.value);
      const karat = karatVal > 0 ? karatVal : (currentItem.karat || 18);
      const weight = Number(row.querySelector('.metal-part-weight')?.value || 0);
      const wastageVal = row.querySelector('.metal-part-wastage')?.value;
      const wastage = (wastageVal !== undefined && wastageVal !== null && wastageVal.trim() !== '') ? Number(wastageVal) : null;
      const directValStr = row.querySelector('.metal-part-direct-value')?.value;
      const directValue = (directValStr !== undefined && directValStr !== null && directValStr.trim() !== '') ? Number(directValStr) : null;

      currentItem.metals.push({ name, karat, weight, wastage, directValue, totalValue: directValue });
    });

    // Stones & Diamonds
    const stoneRows = document.querySelectorAll('.stone-entry-card');
    stoneRows.forEach(row => {
      const customTypeInput = row.querySelector('.stone-custom-type');
      const type = customTypeInput ? (customTypeInput.value.trim() || 'Other Stone') : (row.getAttribute('data-stone-type') || 'Emerald');
      const shape = row.querySelector('.stone-shape').value || 'Mixed';
      const pieces = Number(row.querySelector('.stone-pieces').value || 0);
      const weight = Number(row.querySelector('.stone-weight').value || 0);
      const ratePerCarat = Number(row.querySelector('.stone-rate').value || 0);
      const totalValue = Number(row.querySelector('.stone-total-val').value || 0);

      const component = { type, shape, pieces, weight, ratePerCarat, totalValue };
      if (type.toLowerCase().includes('diamond') || type.toLowerCase().includes('polki')) {
        currentItem.diamondsPolki.push(component);
      } else {
        currentItem.stones.push(component);
      }
    });

    // Perform Evaluation (globalRate for market cost/selling price, mfgGoldRate24kt for home cost)
    const evalResult = Calc.evaluateItem(currentItem, globalRate, mfgGoldRate24kt);

    // Update Form View: Metal subtotal and subtotal dynamically reflect the 24KT Gold Rate set in the form
    document.getElementById('summary-metal-subtotal').textContent = `₹${evalResult.mfgMetalSubtotal.toLocaleString(undefined, { minimumFractionDigits: 2 })}`;
    document.getElementById('summary-total-gross-weight').textContent = `${evalResult.totalGrossWeight.toFixed(3)} g`;
    document.getElementById('summary-total-net-weight').textContent = `${evalResult.totalNetMetalWeight.toFixed(3)} g`;
    const combinedStonesVal = evalResult.stoneSubtotal + evalResult.diamondSubtotal;
    document.getElementById('summary-stone-subtotal').textContent = `₹${combinedStonesVal.toLocaleString(undefined, { minimumFractionDigits: 2 })}`;
    document.getElementById('summary-labour-subtotal').textContent = `₹${evalResult.mfgSubtotal ? currentItem.labourCost.toLocaleString(undefined, { minimumFractionDigits: 2 }) : '0.00'}`;

    document.getElementById('summary-subtotal').textContent = `₹${evalResult.mfgSubtotal.toLocaleString(undefined, { minimumFractionDigits: 2 })}`;

    const commSubtotalEl = document.getElementById('summary-commission-subtotal');
    if (commSubtotalEl) {
      commSubtotalEl.textContent = `₹${(evalResult.commissionValue || 0).toLocaleString(undefined, { minimumFractionDigits: 2 })}`;
    }

    document.getElementById('summary-grand-total').textContent = `₹${evalResult.marketCostPrice.toLocaleString(undefined, { minimumFractionDigits: 2 })}`;

    const mfgCostEl = document.getElementById('summary-mfg-cost');
    if (mfgCostEl) {
      mfgCostEl.textContent = `₹${evalResult.mfgGrandTotal.toLocaleString(undefined, { minimumFractionDigits: 2 })}`;
    }

    // Home Cost display condition
    const homeCostCard = document.getElementById('home-cost-card');
    if (evalResult.hasEmerald) {
      homeCostCard.classList.remove('hidden');
      document.getElementById('summary-home-cost').textContent = `₹${evalResult.homeCostPrice.toLocaleString(undefined, { minimumFractionDigits: 2 })}`;
    } else {
      homeCostCard.classList.add('hidden');
    }

    // Selling Price display
    document.getElementById('summary-selling-price').textContent = `₹${evalResult.sellingPrice.toLocaleString(undefined, { minimumFractionDigits: 2 })}`;
  },

  /**
   * Reset the active item form completely
   */
  resetForm() {
    this.activeItemState = {
      image: null,
      commission: { value: 0, isManual: false },
      profitPercentage: 40
    };

    document.getElementById('jewelry-form').reset();
    const _activeCount = (DBManager.getItems ? DBManager.getItems() : []).filter(i => i.status !== 'Sold').length;
    const _snoEl = document.getElementById('item-sno');
    if (_snoEl) {
      _snoEl.value = '';
      _snoEl.placeholder = `Auto-assigned (#${_activeCount + 1})`;
    }
    const _grossWtEl = document.getElementById('item-gross-weight'); if (_grossWtEl) _grossWtEl.value = '';
    const _karatEl = document.getElementById('item-karat'); if (_karatEl) _karatEl.value = '18';
    const _formWastageEl = document.getElementById('item-wastage'); if (_formWastageEl) _formWastageEl.value = '15.00';
    document.getElementById('item-profit-pct').value = '40.0';
    const _emDiscFormEl = document.getElementById('item-emerald-discount-pct'); if (_emDiscFormEl) _emDiscFormEl.value = '50.0';
    const _mfgDateEl = document.getElementById('item-mfg-date');
    if (_mfgDateEl) _mfgDateEl.value = new Date().toISOString().split('T')[0];
    // Pre-fill the per-item mfg gold rate from the current global rate
    const _globalRate = Number(DBManager.getSettings().goldRate24kt ? DBManager.getSettings().goldRate24kt.ratePerGram : 0);
    const _goldRateEl = document.getElementById('item-gold-rate-24kt');
    if (_goldRateEl) _goldRateEl.value = _globalRate > 0 ? _globalRate : '';
    document.getElementById('metals-list-container').replaceChildren();
    document.getElementById('stones-list-container').replaceChildren();

    const skuInput = document.getElementById('item-sku');
    if (skuInput) {
      skuInput.value = '';
      skuInput.dataset.autoFilled = 'true';
      delete skuInput.dataset.lastAutoSku;
    }

    // Reset image uploader display
    document.getElementById('item-image-file').value = '';
    document.getElementById('uploaded-img-el').src = '';
    document.getElementById('uploader-preview').classList.add('hidden');
    document.getElementById('uploader-prompt').classList.remove('hidden');

    // No checkboxes to uncheck

    // Populate dynamic karat datalist with presets and past inventory karats
    this.populateKaratDatalist();

    // Default metals/stones (can start empty)
    this.resetModalTabs();
    this.updateFormCalculations();
    this.updateSkuSuggestion();

    const badgeEl = document.getElementById('jewelry-modal-status-badge');
    if (badgeEl) badgeEl.replaceChildren();
  },

  /**
   * Populate Gold Karat datalist dynamically from presets and past records
   */
  populateKaratDatalist() {
    const datalist = document.getElementById('jewelry-karat-options');
    if (!datalist) return;

    const baseKarats = [24, 22, 18, 14, 10, 9];
    const usedKarats = new Set(baseKarats);

    const allItems = DBManager.getItems();
    allItems.forEach(item => {
      if (item.karat && Number(item.karat) > 0) {
        usedKarats.add(Number(item.karat));
      }
      (item.metals || []).forEach(m => {
        if (m.karat && Number(m.karat) > 0) {
          usedKarats.add(Number(m.karat));
        }
      });
    });

    const sortedKarats = Array.from(usedKarats).sort((a, b) => b - a);
    datalist.replaceChildren();
    sortedKarats.forEach(k => {
      const opt = document.createElement('option');
      opt.value = String(k);
      opt.textContent = `${k} KT`;
      datalist.appendChild(opt);
    });
  },

  /**
   * Pre-fill the form with item data for editing
   */
  loadItemIntoForm(item) {
    this.resetForm();
    this.populateKaratDatalist();

    // De-reference values to prevent direct mutation of state before save
    this.activeItemState = JSON.parse(JSON.stringify(item));

    const badgeEl = document.getElementById('jewelry-modal-status-badge');
    if (badgeEl) {
      const status = item.status || 'In Stock';
      let statusClass = 'stock';
      let statusLabel = 'In Stock';
      if (status === 'On Memo') {
        statusClass = 'memo';
        statusLabel = 'On Memo';
      } else if (status === 'Sold') {
        statusClass = 'sold';
        statusLabel = 'Sold';
      }
      const span = document.createElement('span');
      span.className = `badge-status ${statusClass}`;
      span.textContent = statusLabel;
      badgeEl.replaceChildren(span);
    }

    const snoVal = item.status === 'Sold' ? '' : (item.sno || (window.Catalog && Catalog.getItemSno ? Catalog.getItemSno(item) : ''));
    const snoInput = document.getElementById('item-sno');
    if (snoInput) {
      snoInput.value = snoVal || '';
    }

    document.getElementById('item-name').value = item.name || '';
    document.getElementById('item-sku').value = item.sku || '';
    document.getElementById('item-category').value = item.category || 'Ring';
    document.getElementById('item-labour').value = item.labourCost || '';
    const _editMfgDateEl = document.getElementById('item-mfg-date');
    if (_editMfgDateEl) _editMfgDateEl.value = item.mfgDate || (item.createdAt ? item.createdAt.split('T')[0] : new Date().toISOString().split('T')[0]);

    // Gross weight, Karat & Wastage on General Tab
    const grossWtEl = document.getElementById('item-gross-weight');
    const karatEl = document.getElementById('item-karat');
    const wastageEl = document.getElementById('item-wastage');

    let loadedGrossWeight = item.grossWeight;
    let loadedKarat = item.karat;
    let loadedWastage = item.wastage !== undefined ? item.wastage : 15;

    // Backward compatibility: If older item had metals array but no root grossWeight
    let additionalMetals = item.metals || [];
    if ((loadedGrossWeight === undefined || loadedGrossWeight === null || Number(loadedGrossWeight) <= 0) && additionalMetals.length > 0) {
      // First metal part can be populated into the General tab
      const firstPart = additionalMetals[0];
      loadedGrossWeight = firstPart.weight;
      loadedKarat = firstPart.karat || 18;
      if (firstPart.wastage !== undefined && firstPart.wastage !== null) {
        loadedWastage = firstPart.wastage;
      }
      additionalMetals = additionalMetals.slice(1);
    }

    if (grossWtEl) grossWtEl.value = loadedGrossWeight !== undefined && loadedGrossWeight !== null ? loadedGrossWeight : '';
    if (karatEl) karatEl.value = String(loadedKarat || 18);
    if (wastageEl) wastageEl.value = loadedWastage !== undefined ? Number(loadedWastage).toFixed(2) : '15.00';

    // Load the saved per-item mfg gold rate (fallback to goldRateAtAddition or global if not set)
    const _savedRate = item.mfgGoldRate24kt || item.goldRateAtAddition || Number(DBManager.getSettings().goldRate24kt ? DBManager.getSettings().goldRate24kt.ratePerGram : 0);
    const _editGoldRateEl = document.getElementById('item-gold-rate-24kt');
    if (_editGoldRateEl) _editGoldRateEl.value = _savedRate > 0 ? _savedRate : '';
    document.getElementById('item-profit-pct').value = item.profitPercentage !== undefined ? Number(item.profitPercentage).toFixed(1) : '40.0';
    const emDiscEl = document.getElementById('item-emerald-discount-pct');
    if (emDiscEl) emDiscEl.value = (item.emeraldDiscountPercentage !== undefined && item.emeraldDiscountPercentage !== null) ? Number(item.emeraldDiscountPercentage).toFixed(1) : ((item.emeraldDiscount !== undefined && item.emeraldDiscount !== null) ? Number(item.emeraldDiscount).toFixed(1) : '50.0');
    document.getElementById('item-description').value = item.description || '';

    // Image Setup
    if (item.image) {
      document.getElementById('uploaded-img-el').src = item.image;
      document.getElementById('uploader-prompt').classList.add('hidden');
      document.getElementById('uploader-preview').classList.remove('hidden');
      this.activeItemState.image = item.image;
    } else {
      document.getElementById('uploaded-img-el').src = '';
      document.getElementById('uploader-prompt').classList.remove('hidden');
      document.getElementById('uploader-preview').classList.add('hidden');
      document.getElementById('item-image-file').value = '';
      this.activeItemState.image = null;
    }

    // Additional Metals Load
    additionalMetals.forEach(part => this.createMetalPartRow(part));

    // Stones Load
    const stones = item.stones || [];
    stones.forEach(stone => this.createStoneRow(stone));

    // Diamonds Load (loaded into same stones container)
    const dp = item.diamondsPolki || [];
    dp.forEach(d => this.createStoneRow({ ...d, type: d.type || 'Diamond' }));

    // Commission Configuration (Manual)
    if (item.commission !== undefined && item.commission !== null) {
      const commVal = typeof item.commission === 'object' ? item.commission.value : item.commission;
      document.getElementById('item-commission').value = (commVal !== undefined && commVal !== null && commVal !== '') ? commVal : '';
    } else {
      document.getElementById('item-commission').value = '';
    }

    this.resetModalTabs();
    this.updateFormCalculations();
    this.updateSkuSuggestion();
  },

  /**
   * Dynamically calculate and display suggested next SKU for selected category
   */
  updateSkuSuggestion() {
    const helperEl = document.getElementById('sku-helper-text');
    if (!helperEl) return;

    const categorySelect = document.getElementById('item-category');
    if (!categorySelect) return;

    const category = categorySelect.value || 'Ring';
    const isEdit = this.activeItemState && this.activeItemState.id !== undefined;

    // Standardized Prefixes mapping (supports both singular and plural)
    const prefixes = {
      'Earrings': 'EAR-',
      'Earring': 'EAR-',
      'Rings': 'RNG-',
      'Ring': 'RNG-',
      'Necklaces': 'NCK-',
      'Necklace': 'NCK-',
      'Bracelets': 'BRC-',
      'Bracelet': 'BRC-',
      'Pendants': 'PND-',
      'Pendant': 'PND-',
      'Other': 'JWL-'
    };

    const prefix = prefixes[category] || 'JWL-';
    const allItems = DBManager.getItems();
    const normCat = (category || '').toLowerCase().replace(/s$/, '');

    const categoryItems = allItems.filter(item => {
      const itemNorm = (item.category || '').toLowerCase().replace(/s$/, '');
      return itemNorm === normCat || (item.sku && item.sku.toUpperCase().startsWith(prefix.toUpperCase()));
    });
    const count = categoryItems.length;

    // Find highest suffix number in existing SKUs of this category
    let maxNum = 0;
    allItems.forEach(item => {
      if (item.sku && item.sku.toUpperCase().startsWith(prefix.toUpperCase())) {
        const match = item.sku.match(/\d+$/);
        if (match) {
          const num = parseInt(match[0], 10);
          if (num > maxNum) {
            maxNum = num;
          }
        }
      }
    });

    const nextNum = maxNum > 0 ? maxNum + 1 : 1;
    const formattedNum = String(nextNum).padStart(2, '0');
    const suggestedSku = `${prefix}${formattedNum}`;

    const skuInput = document.getElementById('item-sku');
    if (skuInput) {
      if (!isEdit && (!skuInput.value || skuInput.dataset.autoFilled === 'true' || skuInput.dataset.lastAutoSku === skuInput.value)) {
        skuInput.value = suggestedSku;
        skuInput.dataset.autoFilled = 'true';
        skuInput.dataset.lastAutoSku = suggestedSku;
      }

      helperEl.replaceChildren();
      if (isEdit) {
        helperEl.appendChild(document.createTextNode(`Next suggestion for new ${category}s: `));
        const skuSpan = document.createElement('span');
        skuSpan.style.color = 'var(--text-gold)';
        skuSpan.style.fontWeight = '600';
        skuSpan.textContent = suggestedSku;
        helperEl.appendChild(skuSpan);
        const countText = ` (${count} ${category}${count === 1 ? '' : 's'} exist)`;
        helperEl.appendChild(document.createTextNode(countText));
      } else {
        helperEl.appendChild(document.createTextNode('Suggested next SKU: '));
        const skuSpan = document.createElement('span');
        skuSpan.id = 'sku-suggestion-value';
        skuSpan.style.color = 'var(--text-gold)';
        skuSpan.style.fontWeight = '600';
        skuSpan.style.cursor = 'pointer';
        skuSpan.style.textDecoration = 'underline';
        skuSpan.title = 'Click to auto-fill';
        skuSpan.textContent = suggestedSku;
        helperEl.appendChild(skuSpan);
        const countText = ` (${count} ${category}${count === 1 ? '' : 's'} exist) — Auto-applied`;
        helperEl.appendChild(document.createTextNode(countText));

        skuSpan.addEventListener('click', () => {
          skuInput.value = suggestedSku;
          skuInput.dataset.autoFilled = 'true';
          skuInput.dataset.lastAutoSku = suggestedSku;
          this.showToast(`Applied SKU: ${suggestedSku}`);
        });
      }
    }
  },

  /**
   * Check if a given SKU matches an existing piece in catalog
   */
  checkSkuDuplicate(enteredSku) {
    const rawSku = (enteredSku !== undefined ? enteredSku : (document.getElementById('item-sku')?.value || '')).trim();
    if (!rawSku) return null;

    const isEdit = this.activeItemState && this.activeItemState.id !== undefined;
    const currentId = isEdit ? this.activeItemState.id : null;

    const db = typeof DBManager !== 'undefined' ? DBManager : (typeof window !== 'undefined' ? window.DBManager : (typeof global !== 'undefined' ? global.DBManager : null));
    const allItems = db ? db.getItems() : [];
    const matched = allItems.find(i => i.sku && i.sku.toLowerCase().trim() === rawSku.toLowerCase() && (!currentId || i.id !== currentId));
    return matched || null;
  },

  /**
   * Render instant real-time warning if entered SKU was already sold, issued on memo, or is active
   */
  renderSkuDuplicateWarning(matched) {
    const helperEl = document.getElementById('sku-helper-text');
    if (!helperEl) return;

    if (!matched) {
      this.updateSkuSuggestion();
      return;
    }

    helperEl.replaceChildren();
    const warnBox = document.createElement('div');
    warnBox.className = 'sku-duplicate-warning-badge';
    warnBox.style.marginTop = '6px';
    warnBox.style.padding = '8px 12px';
    warnBox.style.borderRadius = '6px';
    warnBox.style.fontSize = '12px';
    warnBox.style.display = 'flex';
    warnBox.style.alignItems = 'flex-start';
    warnBox.style.gap = '8px';
    warnBox.style.lineHeight = '1.4';

    if (matched.status === 'Sold') {
      warnBox.style.background = 'rgba(239, 68, 68, 0.12)';
      warnBox.style.border = '1px solid rgba(239, 68, 68, 0.35)';
      warnBox.style.color = '#ef4444';
      warnBox.innerHTML = `
        <span style="font-size:15px;line-height:1;">⚠️</span>
        <div>
          <strong style="text-transform:uppercase;letter-spacing:0.04em;display:block;margin-bottom:2px;">Duplicate Warning: Piece Already Sold</strong>
          <span style="color:var(--text-main);font-weight:400;font-size:11px;">
            SKU "<strong>${UI.escapeHtml(matched.sku)}</strong>" (${UI.escapeHtml(matched.name || 'Jewelry Piece')}) was already <strong>SOLD</strong> to <strong>${UI.escapeHtml(matched.soldTo || 'Direct Sale')}</strong> on <strong>${UI.escapeHtml(matched.soldDate || 'past date')}</strong> for <strong>₹${Number(matched.soldPrice || 0).toLocaleString()}</strong>${matched.issuedMemoNumber ? ' (via Memo ' + UI.escapeHtml(matched.issuedMemoNumber) + ')' : ''}.
          </span>
        </div>
      `;
    } else if (matched.status === 'Issued') {
      warnBox.style.background = 'rgba(59, 130, 246, 0.12)';
      warnBox.style.border = '1px solid rgba(59, 130, 246, 0.35)';
      warnBox.style.color = '#38bdf8';
      warnBox.innerHTML = `
        <span style="font-size:15px;line-height:1;">⚠️</span>
        <div>
          <strong style="text-transform:uppercase;letter-spacing:0.04em;display:block;margin-bottom:2px;">Duplicate Warning: Item Out On Memo</strong>
          <span style="color:var(--text-main);font-weight:400;font-size:11px;">
            SKU "<strong>${UI.escapeHtml(matched.sku)}</strong>" (${UI.escapeHtml(matched.name || 'Jewelry Piece')}) is currently <strong>OUT ON MEMO ${UI.escapeHtml(matched.issuedMemoNumber || '')}</strong> to <strong>${UI.escapeHtml(matched.issuedTo || 'Client')}</strong>.
          </span>
        </div>
      `;
    } else {
      warnBox.style.background = 'rgba(245, 158, 11, 0.12)';
      warnBox.style.border = '1px solid rgba(245, 158, 11, 0.35)';
      warnBox.style.color = '#f59e0b';
      warnBox.innerHTML = `
        <span style="font-size:15px;line-height:1;">⚠️</span>
        <div>
          <strong style="text-transform:uppercase;letter-spacing:0.04em;display:block;margin-bottom:2px;">Duplicate Warning: Active In Inventory</strong>
          <span style="color:var(--text-main);font-weight:400;font-size:11px;">
            SKU "<strong>${UI.escapeHtml(matched.sku)}</strong>" is already in active stock as "<strong>${UI.escapeHtml(matched.name || 'Jewelry Piece')}</strong>".
          </span>
        </div>
      `;
    }
    helperEl.appendChild(warnBox);
  },

  // Setup Global Scroll-to-Top Button for all scrollable screens & modals
  initScrollToTop() {
    const btn = document.getElementById('btn-scroll-to-top');
    if (!btn) return;

    const mainContainer = document.querySelector('.workspace-main');

    const updateVisibility = () => {
      let isScrolled = false;

      // 1. Check workspace-main
      if (mainContainer && mainContainer.scrollTop > 150) {
        isScrolled = true;
      }

      // 2. Check window / body scroll
      if (!isScrolled) {
        const docScroll = window.pageYOffset || document.documentElement.scrollTop || document.body.scrollTop || 0;
        if (docScroll > 150) {
          isScrolled = true;
        }
      }

      // 3. Check open modals
      if (!isScrolled) {
        const openModals = document.querySelectorAll('.modal-overlay:not(.hidden)');
        for (const modal of openModals) {
          const scrollable = modal.querySelector('.modal-body') || modal.querySelector('.modal-card') || modal;
          if (scrollable && scrollable.scrollTop > 150) {
            isScrolled = true;
            break;
          }
        }
      }

      if (isScrolled) {
        btn.classList.add('visible');
      } else {
        btn.classList.remove('visible');
      }
    };

    let ticking = false;
    const onScroll = () => {
      if (!ticking) {
        window.requestAnimationFrame(() => {
          updateVisibility();
          ticking = false;
        });
        ticking = true;
      }
    };

    // Listen on workspace-main
    if (mainContainer) {
      mainContainer.addEventListener('scroll', onScroll, { passive: true });
    }

    // Capture all scroll events from window, modals, or any nested scrollable containers
    window.addEventListener('scroll', onScroll, { passive: true, capture: true });

    // Handle scroll to top click
    btn.addEventListener('click', (e) => {
      e.preventDefault();

      // 1. Scroll any open and scrolled modal
      const openModals = document.querySelectorAll('.modal-overlay:not(.hidden)');
      for (const modal of openModals) {
        const modalBody = modal.querySelector('.modal-body');
        if (modalBody && modalBody.scrollTop > 0) {
          modalBody.scrollTo({ top: 0, behavior: 'smooth' });
        }
        const modalCard = modal.querySelector('.modal-card');
        if (modalCard && modalCard.scrollTop > 0) {
          modalCard.scrollTo({ top: 0, behavior: 'smooth' });
        }
        if (modal.scrollTop > 0) {
          modal.scrollTo({ top: 0, behavior: 'smooth' });
        }
      }

      // 2. Scroll workspace-main
      if (mainContainer && mainContainer.scrollTop > 0) {
        mainContainer.scrollTo({ top: 0, behavior: 'smooth' });
      }

      // 3. Scroll window & document element
      if (window.pageYOffset > 0 || document.documentElement.scrollTop > 0 || document.body.scrollTop > 0) {
        window.scrollTo({ top: 0, behavior: 'smooth' });
        if (document.documentElement) {
          document.documentElement.scrollTo({ top: 0, behavior: 'smooth' });
        }
      }
    });

    this.updateScrollToTop = updateVisibility;
  },

  /**
   * Opens the WhatsApp Memo Reminder Modal with pre-formatted message
   */
  openWhatsAppReminderModal(data) {
    if (!data) return;
    const modal = document.getElementById('modal-whatsapp-reminder');
    if (!modal) return;

    const subEl = document.getElementById('whatsapp-reminder-subtitle');
    const badgeEl = document.getElementById('whatsapp-reminder-aging-badge');
    const phoneInp = document.getElementById('whatsapp-reminder-phone');
    const msgArea = document.getElementById('whatsapp-reminder-message');
    const btnSend = document.getElementById('btn-whatsapp-send-open');
    const btnCopy = document.getElementById('btn-whatsapp-copy-text');

    if (subEl) subEl.textContent = `${data.partyName || 'Broker'} • ${data.reference || 'Memo'}`;

    if (badgeEl) {
      const days = data.daysOpen || 0;
      if (days > 7) {
        badgeEl.textContent = `🚨 ${days} Days Open (Overdue)`;
        badgeEl.style.background = 'rgba(239,68,68,0.15)';
        badgeEl.style.color = '#ef4444';
        badgeEl.style.border = '1px solid rgba(239,68,68,0.3)';
      } else if (days >= 4) {
        badgeEl.textContent = `⚠️ ${days} Days Open`;
        badgeEl.style.background = 'rgba(245,158,11,0.15)';
        badgeEl.style.color = '#f59e0b';
        badgeEl.style.border = '1px solid rgba(245,158,11,0.3)';
      } else {
        badgeEl.textContent = `Active (${days}d)`;
        badgeEl.style.background = 'rgba(80,200,120,0.15)';
        badgeEl.style.color = '#50c878';
        badgeEl.style.border = '1px solid rgba(80,200,120,0.3)';
      }
    }

    if (phoneInp) phoneInp.value = data.phone || '';
    if (msgArea) msgArea.value = data.message || '';

    if (btnSend) {
      const newBtnSend = btnSend.cloneNode(true);
      btnSend.parentNode.replaceChild(newBtnSend, btnSend);
      newBtnSend.addEventListener('click', () => {
        const rawPhone = phoneInp ? phoneInp.value.trim() : '';
        const msg = msgArea ? msgArea.value.trim() : '';
        let cleanPhone = rawPhone.replace(/[^\d+]/g, '');
        if (/^\d{10}$/.test(cleanPhone)) {
          cleanPhone = '91' + cleanPhone;
        } else if (cleanPhone.startsWith('+')) {
          cleanPhone = cleanPhone.substring(1);
        }

        if (data.onSavePhone && rawPhone) {
          try { data.onSavePhone(rawPhone); } catch (e) { console.error(e); }
        }

        let waUrl = '';
        if (cleanPhone) {
          waUrl = `https://api.whatsapp.com/send?phone=${encodeURIComponent(cleanPhone)}&text=${encodeURIComponent(msg)}`;
        } else {
          waUrl = `https://api.whatsapp.com/send?text=${encodeURIComponent(msg)}`;
        }

        window.open(waUrl, '_blank');
        UI.closeModal('modal-whatsapp-reminder');
        UI.showToast('Opening WhatsApp...');
      });
    }

    if (btnCopy) {
      const newBtnCopy = btnCopy.cloneNode(true);
      btnCopy.parentNode.replaceChild(newBtnCopy, btnCopy);
      newBtnCopy.addEventListener('click', async () => {
        const msg = msgArea ? msgArea.value : '';
        try {
          if (navigator.clipboard && navigator.clipboard.writeText) {
            await navigator.clipboard.writeText(msg);
          } else {
            msgArea.select();
            document.execCommand('copy');
          }
          UI.showToast('Message copied to clipboard!');
        } catch (err) {
          UI.showToast('Failed to copy text', true);
        }
      });
    }

    document.querySelectorAll('.modal-close-trigger-whatsapp-reminder').forEach(b => {
      b.onclick = () => UI.closeModal('modal-whatsapp-reminder');
    });

    UI.openModal('modal-whatsapp-reminder');
  }
};

if (typeof module !== 'undefined' && module.exports) {
  module.exports = UI;
}
if (typeof window !== 'undefined') {
  window.UI = UI;
}
