import { deliveryCurrent, finishDelivery } from '@/features/quick-action/services/shared-image';
import { beginImageUpload, claimSharedImage } from '@/features/comfy-node/utils/image-upload';
import { useMotionReduced } from '@/components/ui/design-system/use-motion-reduced';
import { useUploadProgress } from '@/features/comfy-node/components/node/common/use-upload-progress';
import { isUploadCancelled } from '@/features/comfy-node/utils/input-video';
import { MediaViewer } from '@/features/gallery/components/media-viewer';
import { NativeSwitch } from '@/components/ui/design-system/native-controls';
import { ConfirmDialog } from '@/components/self-ui/confirm-dialog';
import { MediaFileRow } from '../../common/media-file-row';
import { useFileIssue } from '../../common/file-issue';
import { Copy, StateIcon } from '@/components/ui/design-system/primitives';
import { useMediaTarget, type MediaTarget } from '../../common/use-media-target';
import { isDraftKey } from '@/features/workflow/stores/run-draft';
import { useUpdateInput, useNodeForm, usePendingNode } from '@/features/comfy-node/components/node/common/node-form';
import { useWorkflowStore } from '@/features/workflow/stores/workflow-store';
import { Node } from '@/features/workflow/types';
import { uploadImage } from '@/services/comfy-api';
import { buildServerUrl } from '@/services/network';
import { clearNodeSchemaCache } from '@/services/node-schema';
import { useNodeSchema } from '@/hooks/use-node-schema';
import { showToast } from '@/utils/toast';
import { BottomSheetModal } from '@gorhom/bottom-sheet';
import * as DocumentPicker from 'expo-document-picker';
import { Image } from 'expo-image';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import * as ImagePicker from 'expo-image-picker';
import { useQuickActionStore } from '@/features/quick-action/stores/quick-action-store';
import { Image as ImageIcon, Share } from '@/constants/icons';
import { useCallback, useEffect, useEffectEvent, useRef, useState } from 'react';
import { View } from 'react-native';
import BaseNode from '../../common/base-node';
import { MediaSource, MediaSourceSheet, MediaSourceSheetRef } from '../../common/media-source-sheet';
import { ServerImagePicker } from '../../common/server-image-picker';
import SubItem from '../../common/sub-item';
import { designTokens as t } from '@/constants/design-tokens';
import { UploadSheet } from '../../common/upload-sheet';

interface LoadImageNodeProps {
  node: Node;
  serverId: string;
  workflowId: string;
  sharedImageId?: string;
  /**
   * The option that means "no image", for loaders whose input is optional
   * (MiniMax's Load Image (optional) has `none`). Shown as the empty tile,
   * left out of the server picker, and what clearing writes. Defaults to ''.
   */
  emptyValue?: string;
}

interface UploadAssetCandidate {
  uri: string;
  fileName?: string | null;
  mimeType?: string | null;
}

export default function LoadImage({ node, serverId, workflowId, sharedImageId, emptyValue = '' }: LoadImageNodeProps) {
  const reduced = useMotionReduced();
  const updateNodeInput = useUpdateInput();
  const target = useMediaTarget(serverId, workflowId, node, 'image');
  const { connection: server, field, current } = target;
  const addQuickAction = useQuickActionStore((state) => state.addAction);
  const removeQuickAction = useQuickActionStore((state) => state.removeAction);
  const form = useNodeForm();
  const pending = usePendingNode(form);
  const savedQuickAction = useQuickActionStore((state) =>
    state.actions.some(
      (a) =>
        a.serverId === serverId &&
        a.workflowId === workflowId &&
        a.targetNodeId === node.id &&
        a.tokenSlot === server?.tokenSlot,
    ),
  );
  const hasQuickAction = pending?.quick ?? savedQuickAction;
  const transferInfo = useUploadProgress(current);
  const { progress: uploadProgress, begin } = transferInfo;
  const isUploading = uploadProgress !== null;
  const [preview, setPreview] = useState<{ field: MediaTarget['field']; value: unknown; uri: string }>();
  const image = preview?.field === field && preview.value === node.inputs.image ? preview.uri : undefined;
  const sourcePickerRef = useRef<MediaSourceSheetRef>(null);
  const [viewing, setViewing] = useState<() => boolean>();
  const [confirm, setConfirm] = useState<{ action: object; apply: () => void }>();
  const fileIssue = useFileIssue(current, () => sourcePickerRef.current?.present());
  const serverPickerModalRef = useRef<BottomSheetModal>(null);
  const [isServerPickerVisible, setIsServerPickerVisible] = useState(false);

  // The server's node definition is exhaustive, so a filename missing from it
  // genuinely isn't on the box — flagged rather than left to fail silently as
  // a broken preview image.
  const schema = useNodeSchema(serverId, node.class_type);
  const imageInput = schema?.inputs.image;
  const hasImage = typeof node.inputs.image === 'string' && !!node.inputs.image && node.inputs.image !== emptyValue;
  const isMissing =
    imageInput?.kind === 'combo' &&
    hasImage &&
    typeof node.inputs.image === 'string' &&
    !imageInput.options.includes(node.inputs.image);

  useEffect(() => {
    if (isUploading) {
      sourcePickerRef.current?.dismiss();
    }
  }, [isUploading]);

  useEffect(() => {
    let isMounted = true;

    const syncPreviewFromNodeInput = async () => {
      const inputImage = node.inputs.image;
      if (!server || typeof inputImage !== 'string' || !inputImage || inputImage === emptyValue) {
        return;
      }

      const baseUrl = await buildServerUrl(server.useSSL, server.host, server.port, '/view');
      const params = new URLSearchParams();
      params.append('type', 'input');
      params.append('filename', inputImage);
      params.append('subfolder', '');
      params.append('rand', Math.random().toString());
      if (server.token) {
        params.append('token', server.token);
      }

      if (isMounted && current()) {
        setPreview({ field, value: inputImage, uri: `${baseUrl}?${params.toString()}` });
      }
    };

    void syncPreviewFromNodeInput().catch(() => {
      if (isMounted) setPreview(undefined);
    });
    return () => {
      isMounted = false;
    };
  }, [server, field, current, node.inputs.image, emptyValue]);

  const normalizeAsset = async (asset: UploadAssetCandidate): Promise<UploadAssetCandidate> => {
    // Always re-encode through ImageManipulator: iOS PHPickerViewController can return
    // HEIC bytes with image/jpeg mimeType and .jpeg extension, so mimeType/filename
    // detection is unreliable.
    const context = ImageManipulator.manipulate(asset.uri);
    const imageRef = await context.renderAsync();
    const result = await imageRef.saveAsync({ format: SaveFormat.JPEG, compress: 0.92 });
    const baseName = (asset.fileName ?? 'image').replace(/\.\w+$/, '');
    return { uri: result.uri, fileName: `${baseName}.jpg`, mimeType: 'image/jpeg' };
  };

  const uploadPickedAsset = async (asset: UploadAssetCandidate, shared?: string) => {
    if (!current()) return;
    const ticket = beginImageUpload({ serverId, server, node: form?.original ?? node, workflowId }, shared);
    let stop: (() => Promise<void>) | undefined;
    const task = begin(
      () => {
        ticket.cancel();
        if (shared) finishDelivery(shared);
        return stop?.();
      },
      { name: asset.fileName || 'Image', uri: asset.uri },
      'Preparing',
    );
    // A consumed system share is owned by its original node, across a remount.
    // Interactive file picks are valid only for their initiating field.
    const valid = () => task.current() && (!!shared || current()) && ticket.current();
    const check = () => {
      if (!task.current()) return false;
      if (valid()) return true;
      showToast.info('Image input changed', 'The current image was kept. Choose an image again to replace it.');
      return false;
    };

    let ready = false;
    let retryable = false;
    try {
      if (asset.mimeType && !asset.mimeType.startsWith('image/') && asset.mimeType !== 'application/octet-stream') {
        if (current()) fileIssue.show('This format is not supported. Choose a different image file.');
        return;
      }
      task.phase('Converting');
      const normalized = await normalizeAsset(asset);
      if (!check()) return;
      ready = true;
      task.phase('Uploading');
      const transfer = uploadImage(
        normalized.uri,
        normalized.fileName ?? 'image.jpg',
        serverId,
        normalized.mimeType ?? undefined,
        (progress) => {
          if (valid()) task.report(progress);
        },
        valid,
      );
      stop = transfer.cancel;
      const response = await transfer.promise;
      if (!check()) return;
      // Add a small delay to ensure the server has processed the image
      await new Promise((resolve) => setTimeout(resolve, 500));
      if (!check()) return;
      if (current()) setPreview({ field, value: form ? response.name : node.inputs.image, uri: response.previewUrl });
      updateNodeInput(workflowId, node.id, 'image', response.name);
      // The server's image list is baked into the node definition, so the file
      // we just uploaded won't appear in the server picker until that is
      // refetched.
      clearNodeSchemaCache(serverId);
    } catch (error) {
      if (valid() && !isUploadCancelled(error)) {
        if (!ready && current()) fileIssue.show();
        else if (current()) {
          retryable = true;
          task.fail(() => {
            if (shared && !deliveryCurrent(shared)) {
              showToast.info('Image share expired', 'Share the image again from Photos.');
              return;
            }
            void uploadPickedAsset(asset, shared);
          });
        }
      }
    } finally {
      ticket.cancel();
      if (shared && !retryable) finishDelivery(shared);
      task.finish();
    }
  };

  // The route contains only a one-time ID. Fetch the file from the verified, in-memory
  // system handoff immediately before preparing it. A URI in a deep link grants no upload.
  const attempted = useRef<string | undefined>(undefined);
  const uploadSharedImage = useEffectEvent((id: string) => {
    const result = claimSharedImage({ node: form?.original ?? node, serverId, server, workflowId }, id);
    if (result.kind === 'expired') {
      showToast.info('Image share expired', 'Share the image again from Photos.');
    }
    if (result.kind !== 'ready') return;
    const { uri } = result;
    void uploadPickedAsset({ uri, fileName: uri.split('/').pop() || 'shared_image.jpg', mimeType: null }, id);
  });
  useEffect(() => {
    if (!sharedImageId || isUploading || attempted.current === sharedImageId) return;
    attempted.current = sharedImageId;
    uploadSharedImage(sharedImageId);
  }, [sharedImageId, isUploading]);

  const handlePickFromLibrary = async () => {
    const permissionResult = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!current()) return;
    if (!permissionResult.granted) {
      fileIssue.show('Photo access is off. Choose a file instead or allow access in Settings.');
      return;
    }

    let result: ImagePicker.ImagePickerResult;
    let timeoutId: ReturnType<typeof setTimeout>;
    try {
      // Wrap with timeout — expo-image-picker can hang on iPad for certain photos
      const pickerPromise = ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        allowsEditing: false,
        quality: 1,
        shouldDownloadFromNetwork: true,
      });
      const timeoutPromise = new Promise<never>((_, reject) => {
        timeoutId = setTimeout(() => reject(new Error('PICKER_TIMEOUT')), 30000);
      });
      result = await Promise.race([pickerPromise, timeoutPromise]);
    } catch (pickerError) {
      if (pickerError instanceof Error && pickerError.message === 'PICKER_TIMEOUT') {
        showToast.error('Photo library timed out', 'Try “Files” instead');
      } else {
        fileIssue.show();
      }
      return;
    } finally {
      clearTimeout(timeoutId!);
    }
    if (result.canceled || !result.assets?.[0]) {
      return;
    }

    await uploadPickedAsset({
      uri: result.assets[0].uri,
      fileName: result.assets[0].fileName,
      mimeType: result.assets[0].mimeType,
    });
  };

  const handlePickFromFiles = async () => {
    const result = await DocumentPicker.getDocumentAsync({
      type: ['image/*'],
      copyToCacheDirectory: true,
      multiple: false,
    });
    if (result.canceled || !result.assets?.[0]) {
      return;
    }

    await uploadPickedAsset({
      uri: result.assets[0].uri,
      fileName: result.assets[0].name,
      mimeType: result.assets[0].mimeType,
    });
  };

  const handlePickFromCamera = async () => {
    const permissionResult = await ImagePicker.requestCameraPermissionsAsync();
    if (!current()) return;
    if (!permissionResult.granted) {
      fileIssue.show('Camera access is off. Choose an existing image.');
      return;
    }

    const result = await ImagePicker.launchCameraAsync({
      mediaTypes: ['images'],
      allowsEditing: false,
      quality: 1,
      cameraType: ImagePicker.CameraType.back,
    });
    if (result.canceled || !result.assets?.[0]) {
      return;
    }

    await uploadPickedAsset({
      uri: result.assets[0].uri,
      fileName: result.assets[0].fileName,
      mimeType: result.assets[0].mimeType,
    });
  };

  const handleClearImage = () => {
    if (!current()) return;
    setPreview(undefined);
    updateNodeInput(workflowId, node.id, 'image', emptyValue);
  };

  const handleOpenSourcePicker = () => {
    if (isUploading || !current()) return;
    sourcePickerRef.current?.present();
  };

  const handleSourcePick = (source: MediaSource) => {
    if (isUploading || !current()) return;
    if (source === 'server') setIsServerPickerVisible(true);
    else
      void { library: handlePickFromLibrary, files: handlePickFromFiles, camera: handlePickFromCamera }
        [source]()
        .catch(() => fileIssue.show());
  };

  const handleCloseServerPicker = useCallback(() => {
    setIsServerPickerVisible(false);
  }, []);

  const handleSelectServerImage = useCallback(
    (filename: string) => {
      if (!current()) return;
      // No upload, no local preview to set: the effect above rebuilds the
      // preview URL from the node's own input value.
      updateNodeInput(workflowId, node.id, 'image', filename);
    },
    [current, updateNodeInput, workflowId, node.id],
  );

  const handleToggleQuickAction = useCallback(() => {
    const original = useQuickActionStore.getState().actions[0];
    const save = () => {
      if (hasQuickAction) {
        // Remove existing quick actions for this node
        const existing = useQuickActionStore
          .getState()
          .actions.filter((a) => a.serverId === serverId && a.workflowId === workflowId && a.targetNodeId === node.id);
        existing.forEach((a) => {
          removeQuickAction(a.id);
        });
        showToast.success('Quick action off', undefined);
      } else {
        const workflow = useWorkflowStore
          .getState()
          .workflow.find((w) => w.id === workflowId && w.serverId === serverId);
        const name = workflow?.name
          ? `${workflow.name} - ${node._meta?.title || 'Image'}`
          : node._meta?.title || 'Load Image';
        addQuickAction({
          name,
          serverId,
          workflowId,
          targetNodeId: node.id,
          tokenSlot: server?.tokenSlot,
        });
        showToast.success('Quick action on', 'Share images from Photos to this node');
      }
    };
    const stage = () => {
      if (!current() || useQuickActionStore.getState().actions[0] !== original) return;
      if (!form) return save();
      const next = !hasQuickAction;
      if (savedQuickAction === next) form.stage('quick', undefined);
      else form.stage('quick', next, { current: () => useQuickActionStore.getState().actions[0] === original, save });
    };
    if (original && !savedQuickAction && !hasQuickAction) setConfirm({ action: original, apply: stage });
    else stage();
  }, [
    current,
    form,
    savedQuickAction,
    server?.tokenSlot,
    hasQuickAction,
    removeQuickAction,
    addQuickAction,
    serverId,
    workflowId,
    node.id,
    node._meta?.title,
  ]);

  return (
    <BaseNode node={node}>
      <SubItem choice title="Image" node={node} dependencies={['image']}>
        <MediaFileRow
          kind="image"
          icon={ImageIcon}
          value={hasImage ? String(node.inputs.image) : image ? 'Image' : undefined}
          missing={isMissing}
          onChoose={handleOpenSourcePicker}
          onClear={handleClearImage}
          onOpen={
            image
              ? () => {
                  if (current()) setViewing(() => current);
                }
              : undefined
          }
        >
          {image ? (
            <Image
              source={{ uri: image }}
              style={{ width: '100%', height: '100%' }}
              contentFit="cover"
              transition={reduced ? 0 : t.motion.base}
              cachePolicy="memory-disk"
            />
          ) : (
            <StateIcon icon={ImageIcon} />
          )}
        </MediaFileRow>
        <UploadSheet state={transferInfo} kind="image" icon={ImageIcon} />
        {viewing === current && image && (
          <MediaViewer
            visible
            viewOnly
            initialIndex={0}
            items={[{ uri: image, kind: 'image' }]}
            onClose={() => setViewing(undefined)}
          />
        )}
        {!isDraftKey(workflowId) && (
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              gap: t.node.inset,
              marginTop: t.layout.gutter,
              minHeight: t.height.touch,
            }}
          >
            <StateIcon icon={Share} size={t.icon.large} />
            <View style={{ flex: 1 }}>
              <Copy>Quick action</Copy>
              <Copy size="metadata" muted>
                Receive images from other apps.
              </Copy>
            </View>
            <NativeSwitch label="Quick action" value={hasQuickAction} onValueChange={handleToggleQuickAction} />
          </View>
        )}
        {confirm && (
          <ConfirmDialog
            isOpen
            title="Use this input instead?"
            description="Images shared from other apps will go to this input. Your current quick action will be replaced."
            confirmText="Use this input"
            onConfirm={() => {
              confirm.apply();
              setConfirm(undefined);
            }}
            onClose={() => setConfirm(undefined)}
          />
        )}
        {fileIssue.dialog}
        <MediaSourceSheet
          ref={sourcePickerRef}
          title="Choose image"
          uploads={['library', 'files', 'camera']}
          onGallery={(file) => void uploadPickedAsset({ uri: file.uri, fileName: file.name, mimeType: file.mimeType })}
          onPick={handleSourcePick}
        />

        <ServerImagePicker
          ref={serverPickerModalRef}
          serverId={serverId}
          classType={node.class_type}
          inputName="image"
          value={typeof node.inputs.image === 'string' ? node.inputs.image : ''}
          emptyValue={emptyValue}
          isVisible={isServerPickerVisible}
          onClose={handleCloseServerPicker}
          onSelect={handleSelectServerImage}
        />
      </SubItem>
    </BaseNode>
  );
}
