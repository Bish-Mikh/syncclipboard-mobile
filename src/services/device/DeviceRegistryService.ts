import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform } from 'react-native';
import { configService } from '../ConfigService';

const DEVICE_NAME_STORAGE_KEY = '@syncclipboard_device_name';
const DEFAULT_REGISTRY_PORT = 5034;

export interface ParsedTargetFile {
  targetDevice: string;
  cleanName: string;
}

/**
 * Remove filesystem-unsafe characters and reserved `__` separators from a device tag.
 */
export function sanitizeDeviceTag(name: string | null | undefined): string {
  if (!name) return '';
  return name
    .trim()
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '')
    .replace(/__/g, '_')
    .trim();
}

/**
 * Format a filename for device-targeted delivery: `__TO__<TargetDevice>__<FileName>`.
 */
export function formatTargetedFileName(targetDevice: string, fileName: string): string {
  const safeTarget = sanitizeDeviceTag(targetDevice);
  if (!safeTarget) return fileName;
  return `__TO__${safeTarget}__${fileName}`;
}

/**
 * Parse a targeted filename (`__TO__<TargetDevice>__<CleanName>`).
 * Returns null if the filename is untargeted.
 */
export function parseTargetedFileName(rawName: string | null | undefined): ParsedTargetFile | null {
  if (!rawName || !rawName.startsWith('__TO__')) {
    return null;
  }
  const sep = rawName.indexOf('__', 6);
  if (sep <= 6) {
    return null;
  }
  const targetDevice = rawName.substring(6, sep).trim();
  const cleanName = rawName.substring(sep + 2) || 'ReceivedFile';
  if (!targetDevice) {
    return null;
  }
  return { targetDevice, cleanName };
}

/**
 * Derive the companion Device Registry base URL (port 5034) from the active SyncClipboard server URL.
 */
async function getRegistryBaseUrl(): Promise<string | null> {
  const server = await configService.getActiveServer();
  const rawUrl = server && 'url' in server ? (server as { url?: string }).url : undefined;
  if (!rawUrl) return null;
  try {
    const parsed = new URL(rawUrl);
    return `${parsed.protocol}//${parsed.hostname}:${DEFAULT_REGISTRY_PORT}`;
  } catch {
    return null;
  }
}

function getDefaultDeviceName(): string {
  const constants = Platform.constants as { Model?: string; Brand?: string } | undefined;
  const fallback = constants?.Model || constants?.Brand || Platform.OS || 'Android';
  return sanitizeDeviceTag(fallback) || 'Android';
}

export class DeviceRegistryService {
  async getDeviceName(): Promise<string> {
    try {
      const saved = await AsyncStorage.getItem(DEVICE_NAME_STORAGE_KEY);
      const clean = sanitizeDeviceTag(saved);
      if (clean) return clean;
    } catch {
      // ignore storage errors and fall back to model name
    }
    const def = getDefaultDeviceName();
    try {
      await AsyncStorage.setItem(DEVICE_NAME_STORAGE_KEY, def);
    } catch {
      // ignore
    }
    return def;
  }

  async setDeviceName(newName: string): Promise<string> {
    const oldName = await this.getDeviceName();
    const cleanNew = sanitizeDeviceTag(newName) || getDefaultDeviceName();
    await AsyncStorage.setItem(DEVICE_NAME_STORAGE_KEY, cleanNew);
    await this.registerDevice(cleanNew, oldName);
    return cleanNew;
  }

  async registerDevice(name?: string, oldName?: string): Promise<string[]> {
    const baseUrl = await getRegistryBaseUrl();
    if (!baseUrl) return [];
    const deviceName = sanitizeDeviceTag(name) || (await this.getDeviceName());
    try {
      const resp = await fetch(`${baseUrl}/devices`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: deviceName, oldName: sanitizeDeviceTag(oldName) || undefined }),
      });
      if (!resp.ok) return [];
      const data = (await resp.json()) as { devices?: unknown };
      if (!Array.isArray(data?.devices)) return [];
      return data.devices
        .map((item) => sanitizeDeviceTag(String(item)))
        .filter((item) => item.length > 0);
    } catch {
      return [];
    }
  }

  async fetchPeerDevices(): Promise<string[]> {
    const selfName = await this.getDeviceName();
    const all = await this.registerDevice(selfName);
    return all.filter((d) => d.toLowerCase() !== selfName.toLowerCase());
  }

  async shouldAcceptIncomingFile(rawFileName: string | null | undefined): Promise<{
    accept: boolean;
    cleanName: string;
  }> {
    const parsed = parseTargetedFileName(rawFileName);
    if (!parsed) {
      return { accept: true, cleanName: rawFileName || 'ReceivedFile' };
    }
    const selfName = await this.getDeviceName();
    const matches = parsed.targetDevice.toLowerCase() === selfName.toLowerCase();
    return { accept: matches, cleanName: parsed.cleanName };
  }
}

export const deviceRegistryService = new DeviceRegistryService();
