import { useEffect, useRef } from 'react';
import { useTelemetry } from '@/hooks/useTelemetry';

type Props = Omit<React.InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange'> & {
  value: string;
  onChange: (value: string) => void;
};

/** Values this component filled in, so a form reopened later still counts as untouched. */
const filledIn = new Set<string>();

/**
 * A location field that starts with the player's current in-game location and follows it
 * until the player types something. Without telemetry it is an ordinary text input.
 */
export function LocationInput({ value, onChange, ...rest }: Props) {
  const { location } = useTelemetry();
  const edited = useRef(value !== '' && !filledIn.has(value));
  const lastValue = useRef(value);

  useEffect(() => {
    if (value !== lastValue.current) {
      // The form changed the value itself, e.g. cleared it after saving.
      lastValue.current = value;
      edited.current = value !== '';
    }
    if (location && !edited.current && value !== location) {
      filledIn.add(location);
      lastValue.current = location;
      onChange(location);
    }
  }, [location, value, onChange]);

  return (
    <input
      {...rest}
      value={value}
      title={location && value === location ? 'Your current location in the game' : undefined}
      onChange={e => {
        edited.current = true;
        lastValue.current = e.target.value;
        onChange(e.target.value);
      }}
    />
  );
}
