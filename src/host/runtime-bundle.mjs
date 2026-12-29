// ============================================================================
// Antigravity Creative — Сборка JS-выражений для инъекции в окно Antigravity
// Считывает runtime-скрипты (core.js, settings-ui.js) и базовый CSS,
// заворачивая их в изолированные IIFE-строки для CDP Runtime.evaluate.
// ============================================================================

import fs from 'node:fs';
import path from 'node:path';

// ============================================================================
// 1. Чтение исходников рантайма
// ============================================================================

/**
 * Считывает свежие исходники клиентского рантайма и базовых стилей с диска.
 */
export function readRuntimeAssets(pluginRoot) {
  const coreJs = fs.readFileSync(path.join(pluginRoot, 'src', 'runtime', 'core.js'), 'utf8');
  const settingsUiJs = fs.readFileSync(path.join(pluginRoot, 'src', 'runtime', 'settings-ui.js'), 'utf8');
  const baseCss = fs.readFileSync(path.join(pluginRoot, 'src', 'styles', 'creative-ui.css'), 'utf8');
  return { coreJs, settingsUiJs, baseCss };
}

// ============================================================================
// 2. Генераторы выражений для CDP Runtime.evaluate
// ============================================================================

/**
 * Собирает полное выражение первичного запуска (или полной перезагрузки) рантайма в окне.
 * Предварительно вызывает `destroy()` у прошлой копии, чтобы не оставлять дубликатов DOM/таймеров.
 */
export function buildBootstrapExpression(pluginRoot, snapshot, version = '1.0.0') {
  const { coreJs, settingsUiJs, baseCss } = readRuntimeAssets(pluginRoot);
  const bootPayload = {
    version,
    baseCss,
    snapshot,
  };
  const modCount = (snapshot?.mods || []).length;

  return `(function bootstrapAntigravityCreative() {
    try {
      if (window.__agCreative && typeof window.__agCreative.destroy === 'function') {
        window.__agCreative.destroy();
      }
    } catch (_error) {
      // Предыдущий рантайм мог находиться в частично разрушенном состоянии
    }
    ${coreJs}
    ${settingsUiJs}
    if (window.__agCreative && typeof window.__agCreative.boot === 'function') {
      window.__agCreative.boot(${JSON.stringify(bootPayload)});
      return { ok: true, version: ${JSON.stringify(version)}, mods: ${modCount} };
    }
    return { ok: false, error: 'boot_missing' };
  })();`;
}

/**
 * Собирает выражение инкрементальной доставки нового снимка состояния модов в живое окно.
 */
export function buildStatePushExpression(snapshot) {
  return `(function pushAntigravityCreativeSnapshot() {
    if (window.__agCreative && typeof window.__agCreative.applyHostSnapshot === 'function') {
      window.__agCreative.applyHostSnapshot(${JSON.stringify(snapshot)});
      return true;
    }
    return false;
  })();`;
}

/**
 * Собирает выражение полного отката всех внедрённых стилей, DOM-узлов и таймеров.
 */
export function buildTeardownExpression() {
  return `(function teardownAntigravityCreative() {
    try {
      if (window.__agCreative && typeof window.__agCreative.destroy === 'function') {
        window.__agCreative.destroy();
      }
      delete window.__agCreative;
      return true;
    } catch (_error) {
      return false;
    }
  })();`;
}

/**
 * Собирает выражение доставки ответа от Node-хоста обратно в ожидающий Promise в браузере.
 */
export function buildReplyExpression(requestId, resultPayload) {
  return `(function deliverAntigravityCreativeReply() {
    if (window.__agCreative && typeof window.__agCreative._onHostReply === 'function') {
      window.__agCreative._onHostReply(${JSON.stringify(requestId)}, ${JSON.stringify(resultPayload)});
    }
  })();`;
}
