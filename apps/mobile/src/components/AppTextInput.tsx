import { getActiveColorScheme, theme } from "@fantappero/ui/theme";
import { forwardRef } from "react";
import { TextInput, type TextInputInstance, type TextInputProps } from "react-native";
import { useAppTheme } from "../theme/AppTheme";
import { inputPlaceholderColor } from "../theme/inputPlaceholder";

const { colors } = theme;

/**
 * TextInput il cui testo d'esempio segue il tema: grigio scuro nel tema chiaro, grigio tenue (non più
 * bianco) nel tema scuro, così non si confonde con il testo scritto (`theme/inputPlaceholder.ts`).
 */
export const AppTextInput = forwardRef<TextInputInstance, TextInputProps>(function AppTextInput(props, ref) {
  useAppTheme();
  return (
    <TextInput
      {...props}
      ref={ref}
      placeholderTextColor={inputPlaceholderColor(getActiveColorScheme(), colors)}
    />
  );
});
