import { ComponentProps } from 'react';
import LoadImage from '../base/load-image';

/** Load Image (optional): Load Image's tile, where `none` (no image) is the empty state. */
export default function MiniMaxLoadImageOptional(props: ComponentProps<typeof LoadImage>) {
  return <LoadImage {...props} emptyValue="none" />;
}
