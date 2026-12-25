import { EmptyState } from '@/components/self-ui/empty-state';
import { ImageIcon } from '@/constants/icons';
import { Sheet, SheetActions } from '@/components/ui/design-system/overlays';
import { Action, Copy } from '@/components/ui/design-system/primitives';
import { designTokens as t } from '@/constants/design-tokens';
import { MediaTile } from '@/features/gallery/components/media-tile';
import { useMediaStore, type MediaAsset } from '@/features/gallery/stores/media-store';
import { spoken } from '@/utils/spoken';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { View } from 'react-native';

const COLUMNS = 4;
const GAP = t.layout.related;

// Two web records can point at the same URL. Follow the record through
// reordering and metadata refreshes, never a different image in its place.
function sameImage(left: MediaAsset, right: MediaAsset) {
  return left === right || (!!left.id && left.id === right.id && left.path === right.path);
}

interface GalleryPickerProps {
  open: boolean;
  limit: number;
  onClose: () => void;
  onPhotos?: () => void;
  onPick: (assets: MediaAsset[]) => void;
}

/** Defer reading and rendering the gallery until the sheet is presented. */
export function GalleryPickerSheet(props: GalleryPickerProps) {
  const photos = useRef(false);
  return (
    <Sheet
      open={props.open}
      onClose={props.onClose}
      title="From Gallery"
      stackBehavior="push"
      onDismiss={() => {
        if (photos.current) {
          photos.current = false;
          props.onPhotos?.();
        }
      }}
    >
      <GalleryChoices
        {...props}
        onPhotos={
          props.onPhotos
            ? () => {
                photos.current = true;
                props.onClose();
              }
            : undefined
        }
      />
    </Sheet>
  );
}

function GalleryChoices({ open, limit, onClose, onPick, onPhotos }: GalleryPickerProps) {
  const all = useMediaStore((s) => (open ? s.assets : undefined));
  const images = useMemo(() => all?.filter((asset) => asset.kind === 'image') ?? [], [all]);
  const [shown, setShown] = useState(40);
  const [chosen, setChosen] = useState<MediaAsset[]>([]);
  // A picker result can arrive while this sheet is open. A removed or replaced
  // asset must not occupy a slot or be silently exchanged for its replacement.
  const active = open
    ? chosen.flatMap((item) => images.find((asset) => sameImage(item, asset)) ?? []).slice(0, limit)
    : [];
  if (active.length !== chosen.length || active.some((item, index) => item !== chosen[index])) setChosen(active);

  // A delayed Attach event belongs to exactly one selection. Invalidate it as
  // soon as the selection changes, the sheet closes, or the first tap commits.
  const pending = useRef<MediaAsset[] | null>(null);
  useLayoutEffect(() => {
    pending.current = open && chosen.length ? chosen : null;
    return () => {
      pending.current = null;
    };
  }, [chosen, open]);

  // Bind both gestures to the current record, including images that share a URL.
  const toggles = useMemo(
    () =>
      images.map(
        (asset) => () =>
          setChosen((current) =>
            current.includes(asset)
              ? current.filter((item) => item !== asset)
              : current.length < limit
                ? [...current, asset]
                : current,
          ),
      ),
    [images, limit],
  );

  if (!open) return null;
  const attachLabel =
    active.length === 0 ? 'Attach' : `Attach ${active.length} ${active.length === 1 ? 'image' : 'images'}`;
  return (
    <>
      <Copy size="label" muted accessibilityLiveRegion="polite">
        {limit === 0 ? 'Remove an attachment to add another.' : `${limit - active.length} of ${limit} remaining`}
      </Copy>
      {images.length === 0 ? (
        <EmptyState
          align="message"
          icon={ImageIcon}
          title="No images yet"
          action={
            onPhotos && limit > 0 ? (
              <Action kind="text" testID="agent-choose-photos" onPress={onPhotos}>
                Choose Photos
              </Action>
            ) : undefined
          }
        >
          {onPhotos && limit > 0 ? 'Create an image or choose Photos.' : 'Create an image to add it here.'}
        </EmptyState>
      ) : (
        <View style={{ gap: GAP }}>
          {/* Equal flex cells use the sheet's actual content width, even when the window is much wider.
          Empty cells keep a partial last row aligned with all the other rows. */}
          {Array.from({ length: Math.ceil(Math.min(shown, images.length) / COLUMNS) }, (_, row) => (
            <View key={row} style={{ flexDirection: 'row', gap: GAP }}>
              {Array.from({ length: COLUMNS }, (_, column) => {
                const index = row * COLUMNS + column;
                const asset = images[index];
                const selected = active.includes(asset);
                return (
                  <View key={column} style={{ flex: 1, minWidth: 0 }}>
                    {asset && (
                      <MediaTile
                        key={asset.id}
                        assetId={asset.id}
                        uri={asset.path}
                        kind="image"
                        description={spoken(
                          asset.metadata.producedBy?.workflowName,
                          `Item ${index + 1} of ${images.length}`,
                        )}
                        selecting
                        selectionStyle="picker"
                        pickOrder={selected ? active.indexOf(asset) + 1 : undefined}
                        selected={selected}
                        disabled={!selected && active.length >= limit}
                        onPress={toggles[index]}
                        onLongPress={toggles[index]}
                      />
                    )}
                  </View>
                );
              })}
            </View>
          ))}
        </View>
      )}
      {shown < images.length && (
        <Action kind="text" onPress={() => setShown((current) => current + 40)}>
          More images
        </Action>
      )}
      <SheetActions>
        <Action
          kind="primary"
          fill
          testID="agent-attach-photos"
          label={active.length ? attachLabel : 'Attach, no images selected'}
          disabled={active.length === 0}
          onPress={() => {
            if (pending.current !== chosen) return;
            pending.current = null;
            onPick(active);
            onClose();
          }}
        >
          {attachLabel}
        </Action>
      </SheetActions>
    </>
  );
}
