import React from "react";
import { StyleSheet, TouchableOpacity, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";

const ReorderArrows = ({ index, count, onMove, darkMode = false }) => {
  const color = darkMode ? "#ffffff" : "#000";
  const disabledColor = darkMode ? "#555" : "#bbb";
  const canUp = index > 0;
  const canDown = index < count - 1;
  return (
    <View style={styles.row}>
      <TouchableOpacity
        onPress={() => onMove(index, index - 1)}
        disabled={!canUp}
        hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
        accessibilityLabel='Move up'
        style={styles.btn}
      >
        <Ionicons name='arrow-up' size={20} color={canUp ? color : disabledColor} />
      </TouchableOpacity>
      <TouchableOpacity
        onPress={() => onMove(index, index + 1)}
        disabled={!canDown}
        hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
        accessibilityLabel='Move down'
        style={styles.btn}
      >
        <Ionicons name='arrow-down' size={20} color={canDown ? color : disabledColor} />
      </TouchableOpacity>
    </View>
  );
};

const styles = StyleSheet.create({
  row: { flexDirection: "row", justifyContent: "flex-end", marginBottom: 4 },
  btn: { paddingHorizontal: 10, paddingVertical: 2 },
});

export default ReorderArrows;
