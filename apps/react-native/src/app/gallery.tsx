import { View } from 'react-native';
import { useContentInsets } from '@/hooks/use-floating-insets';
import { useDesign } from '@/components/ui/design-system/primitives';
import { Gallery } from '@/features/gallery/components/gallery';
export default function GalleryScreen() {
  const c = useDesign();
  // Clears the home indicator, or the live bar where it floats over the page.
  const insets = useContentInsets();
  // The Gallery owns its app bar: it turns into the selection bar while selecting.
  return (
    <View style={{ flex: 1, backgroundColor: c.paper }}>
      <Gallery bottomInset={insets.bottom} />
    </View>
  );
}
