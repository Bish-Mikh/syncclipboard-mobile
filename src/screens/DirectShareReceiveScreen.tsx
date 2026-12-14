/**
 * Direct Share Receive Screen
 * Handles incoming Android share intents with a minimal device-targeted picker for file shares.
 */

import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { useTranslation } from 'react-i18next';
import {
  createContentFromFile,
  createContentFromText,
  createContentFromMultipleFiles,
} from '@/utils/clipboard/clipboardContentUtils';
import { setRemoteClipboard } from '@/services/sync/ClipboardSyncActions';
import { QuickLoadingPage } from '@/components/QuickLoadingPage';
import {
  deviceRegistryService,
  formatTargetedFileName,
} from '@/services/device/DeviceRegistryService';
import type { ProgressInfo } from 'native-util';
import type { ShareData } from '@/QuickActionApp';

interface DirectShareReceiveScreenProps {
  shareData: ShareData;
  onComplete: () => void;
  overlayMode?: boolean;
}

export const DirectShareReceiveScreen: React.FC<DirectShareReceiveScreenProps> = ({
  shareData,
  onComplete,
  overlayMode = false,
}) => {
  const { t } = useTranslation();
  const isFileShare = shareData.type === 'file' && Boolean(shareData.uri);

  const [loadingDevices, setLoadingDevices] = useState<boolean>(isFileShare);
  const [peerDevices, setPeerDevices] = useState<string[]>([]);
  const [selectedTarget, setSelectedTarget] = useState<string | null>(null);

  const [loadingText, setLoadingText] = useState(() => t('shareReceive.processingFile'));
  const [progress, setProgress] = useState<ProgressInfo | null>(null);
  const [previewText, setPreviewText] = useState<string | undefined>(undefined);
  const [previewImage, setPreviewImage] = useState<string | undefined>(undefined);

  const loadPeers = useCallback(async () => {
    setLoadingDevices(true);
    try {
      const peers = await deviceRegistryService.fetchPeerDevices();
      setPeerDevices(peers);
    } finally {
      setLoadingDevices(false);
    }
  }, []);

  useEffect(() => {
    if (isFileShare) {
      void loadPeers();
    }
  }, [isFileShare, loadPeers]);

  const task = useCallback(
    async (signal: AbortSignal) => {
      // Handle text share
      if (shareData.type === 'text' && shareData.text) {
        setLoadingText(t('shareReceive.uploadingText'));
        setPreviewText(shareData.text.slice(0, 100));
        const textContent = await createContentFromText(shareData.text, { signal });
        await setRemoteClipboard(textContent, signal);
        return;
      }

      // Handle single file share (tagged for the selected target device)
      if (shareData.type === 'file' && shareData.uri) {
        const baseName = shareData.fileName || extractFileNameFromUri(shareData.uri);
        const fileName = selectedTarget
          ? formatTargetedFileName(selectedTarget, baseName)
          : baseName;
        const mimeType = shareData.mimeType || 'application/octet-stream';

        setLoadingText(selectedTarget ? `Sending to ${selectedTarget}...` : t('shareReceive.uploadingFile'));
        setPreviewText(baseName);

        if (mimeType.startsWith('image/')) {
          setPreviewImage(shareData.uri);
        }

        const content = await createContentFromFile(shareData.uri, fileName, mimeType, undefined, {
          signal,
        });

        await setRemoteClipboard(content, signal, (info) => {
          setProgress(info ?? null);
        });
        return;
      }

      // Handle multiple files — create Group content from all files
      if (shareData.type === 'multiple' && shareData.uris && shareData.uris.length > 0) {
        const entries = shareData.uris.map((uri, i) => ({
          uri,
          fileName: shareData.fileNames?.[i] ?? extractFileNameFromUri(uri),
        }));

        const fileListText = entries.map((e) => e.fileName).join(', ');
        setLoadingText(t('shareReceive.processingMultipleFiles', { count: entries.length }));
        setPreviewText(fileListText);

        const content = await createContentFromMultipleFiles(entries, {
          signal,
          onProgress: ({ current, total }) => {
            setLoadingText(t('shareReceive.processingFileProgress', { current, total }));
          },
        });

        await setRemoteClipboard(content, signal, (info) => {
          setProgress(info ?? null);
        });
        return;
      }

      throw new Error(t('shareReceive.noContent'));
    },
    [shareData, selectedTarget, t]
  );

  // Show minimal device picker before uploading single files (hides current device; no "All" option)
  if (isFileShare && !selectedTarget) {
    const displayFileName =
      shareData.fileName || (shareData.uri ? extractFileNameFromUri(shareData.uri) : 'File');

    return (
      <View style={styles.backdrop}>
        <View style={styles.card}>
          <Text style={styles.fileName} numberOfLines={1}>
            {displayFileName}
          </Text>

          {loadingDevices ? (
            <View style={styles.centerRow}>
              <ActivityIndicator size="small" color="#3b82f6" />
            </View>
          ) : peerDevices.length === 0 ? (
            <View style={styles.emptyBox}>
              <Text style={styles.emptyText}>No other devices found on the registry.</Text>
              <TouchableOpacity style={styles.secondaryButton} onPress={() => void loadPeers()}>
                <Text style={styles.buttonText}>Refresh</Text>
              </TouchableOpacity>
            </View>
          ) : (
            <ScrollView style={styles.deviceList}>
              {peerDevices.map((device) => (
                <TouchableOpacity
                  key={device}
                  style={styles.deviceButton}
                  onPress={() => setSelectedTarget(device)}
                >
                  <Text style={styles.buttonText}>{device}</Text>
                </TouchableOpacity>
              ))}
            </ScrollView>
          )}

          <TouchableOpacity style={styles.cancelButton} onPress={onComplete}>
            <Text style={styles.cancelText}>Cancel</Text>
          </TouchableOpacity>
        </View>
      </View>
    );
  }

  return (
    <QuickLoadingPage
      task={task}
      loadingText={loadingText}
      successText={t('shareReceive.success')}
      failureText={t('shareReceive.failed')}
      onComplete={onComplete}
      progress={progress}
      previewText={previewText}
      previewImage={previewImage}
      overlayMode={overlayMode}
    />
  );
};

/**
 * Extract file name from URI
 */
function extractFileNameFromUri(uri: string): string {
  try {
    const url = new URL(uri);
    const pathname = url.pathname;
    const fileName = pathname.substring(pathname.lastIndexOf('/') + 1);
    return decodeURIComponent(fileName) || 'shared_file';
  } catch {
    return 'shared_file';
  }
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.55)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20,
  },
  card: {
    width: '100%',
    maxWidth: 360,
    backgroundColor: '#18181c',
    borderRadius: 14,
    padding: 18,
  },
  fileName: {
    color: '#ffffff',
    fontSize: 15,
    fontWeight: '600',
    marginBottom: 14,
  },
  centerRow: {
    paddingVertical: 20,
    alignItems: 'center',
  },
  deviceList: {
    maxHeight: 240,
  },
  deviceButton: {
    backgroundColor: '#2563eb',
    borderRadius: 10,
    paddingVertical: 12,
    paddingHorizontal: 14,
    marginBottom: 8,
    alignItems: 'center',
  },
  secondaryButton: {
    backgroundColor: '#373a42',
    borderRadius: 10,
    paddingVertical: 10,
    paddingHorizontal: 14,
    alignItems: 'center',
    marginTop: 10,
  },
  buttonText: {
    color: '#ffffff',
    fontSize: 15,
    fontWeight: '600',
  },
  emptyBox: {
    paddingVertical: 8,
  },
  emptyText: {
    color: '#b4b9c3',
    fontSize: 13,
    textAlign: 'center',
  },
  cancelButton: {
    marginTop: 6,
    paddingVertical: 10,
    alignItems: 'center',
  },
  cancelText: {
    color: '#9ca3af',
    fontSize: 14,
  },
});
