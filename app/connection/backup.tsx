import { useState } from "react"
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  ScrollView,
  KeyboardAvoidingView,
  Platform,
  StyleSheet,
  useColorScheme,
  ActivityIndicator,
  Alert,
  Share,
} from "react-native"
import { router } from "expo-router"
import { Ionicons } from "@expo/vector-icons"
import { useTranslation } from "react-i18next"
import * as Clipboard from "expo-clipboard"
import * as Crypto from "expo-crypto"
import { useConnections } from "../../src/stores/connections"
import { BackupError, decryptBackup, encryptBackup } from "../../src/lib/connections-backup"

// Password-protected export and import of saved connections. The backup is
// one line of text: share it to any app that keeps text (notes, files,
// a cloud folder, a message to yourself) and paste it back after a reinstall.
export default function ConnectionBackupScreen() {
  const isDark = useColorScheme() === "dark"
  const { t } = useTranslation()
  const { connections, exportConnections, importConnections } = useConnections()

  const [exportPassword, setExportPassword] = useState("")
  const [exportConfirm, setExportConfirm] = useState("")
  const [backupText, setBackupText] = useState("")
  const [importText, setImportText] = useState("")
  const [importPassword, setImportPassword] = useState("")
  const [busy, setBusy] = useState<"export" | "import" | null>(null)

  const errorMessage = (err: unknown): string => {
    if (err instanceof BackupError) {
      switch (err.kind) {
        case "password":
          return t("backup.alerts.wrongPassword")
        case "format":
          return t("backup.alerts.damaged")
        case "weak-password":
          return t("backup.alerts.weakPassword")
        case "empty":
          return t("backup.alerts.empty")
      }
    }
    return err instanceof Error ? err.message : String(err)
  }

  const handleExport = async () => {
    if (exportPassword !== exportConfirm) {
      Alert.alert(t("backup.alerts.title"), t("backup.alerts.mismatch"))
      return
    }
    setBusy("export")
    try {
      const list = await exportConnections()
      const text = await encryptBackup(list, exportPassword, (n) => Crypto.getRandomBytes(n))
      setBackupText(text)
      setExportPassword("")
      setExportConfirm("")
    } catch (err) {
      Alert.alert(t("backup.alerts.title"), errorMessage(err))
    } finally {
      setBusy(null)
    }
  }

  const handleShare = async () => {
    try {
      await Share.share({ message: backupText })
    } catch {
      // The user closed the share sheet; nothing to report.
    }
  }

  const handleCopy = async () => {
    await Clipboard.setStringAsync(backupText)
    Alert.alert(t("backup.alerts.title"), t("backup.alerts.copied"))
  }

  const handlePaste = async () => {
    setImportText((await Clipboard.getStringAsync()).trim())
  }

  const handleImport = async () => {
    setBusy("import")
    try {
      const list = await decryptBackup(importText, importPassword)
      const { added, skipped } = await importConnections(list)
      setImportPassword("")
      Alert.alert(t("backup.alerts.title"), t("backup.alerts.imported", { added, skipped }), [
        { text: t("common.ok"), onPress: () => router.back() },
      ])
    } catch (err) {
      Alert.alert(t("backup.alerts.title"), errorMessage(err))
    } finally {
      setBusy(null)
    }
  }

  const input = [styles.input, isDark && styles.inputDark]
  const placeholderColor = isDark ? "#666666" : "#999999"
  const button = [styles.button, isDark && styles.buttonDark]
  const buttonText = [styles.buttonText, isDark && styles.buttonTextDark]

  return (
    <KeyboardAvoidingView
      style={[styles.container, isDark && styles.containerDark]}
      behavior={Platform.OS === "ios" ? "padding" : undefined}
    >
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <Text style={[styles.hint, isDark && styles.hintDark]}>{t("backup.intro")}</Text>

        <Text style={[styles.sectionTitle, isDark && styles.textDark]}>{t("backup.exportTitle")}</Text>
        <Text style={[styles.hint, isDark && styles.hintDark]}>
          {t("backup.exportHint", { count: connections.length })}
        </Text>
        {backupText ? (
          <>
            <TextInput
              style={[...input, styles.blob]}
              value={backupText}
              editable={false}
              multiline
              testID="backup-export-text"
            />
            <View style={styles.row}>
              <TouchableOpacity style={[...button, styles.rowButton]} onPress={handleShare}>
                <Ionicons name="share-outline" size={18} color={isDark ? "#0a0a0a" : "#ffffff"} />
                <Text style={buttonText}>{t("backup.shareButton")}</Text>
              </TouchableOpacity>
              <TouchableOpacity style={[...button, styles.rowButton]} onPress={handleCopy}>
                <Ionicons name="copy-outline" size={18} color={isDark ? "#0a0a0a" : "#ffffff"} />
                <Text style={buttonText}>{t("backup.copyButton")}</Text>
              </TouchableOpacity>
            </View>
          </>
        ) : (
          <>
            <Text style={[styles.label, isDark && styles.textDark]}>{t("backup.passwordLabel")}</Text>
            <TextInput
              style={input}
              value={exportPassword}
              onChangeText={setExportPassword}
              secureTextEntry
              autoCapitalize="none"
              autoCorrect={false}
              placeholderTextColor={placeholderColor}
              testID="backup-export-password"
            />
            <Text style={[styles.label, isDark && styles.textDark]}>{t("backup.confirmLabel")}</Text>
            <TextInput
              style={input}
              value={exportConfirm}
              onChangeText={setExportConfirm}
              secureTextEntry
              autoCapitalize="none"
              autoCorrect={false}
              placeholderTextColor={placeholderColor}
              testID="backup-export-confirm"
            />
            <TouchableOpacity style={button} onPress={handleExport} disabled={busy !== null}>
              {busy === "export" ? (
                <ActivityIndicator color={isDark ? "#0a0a0a" : "#ffffff"} />
              ) : (
                <Text style={buttonText}>{t("backup.exportButton")}</Text>
              )}
            </TouchableOpacity>
          </>
        )}

        <Text style={[styles.sectionTitle, isDark && styles.textDark]}>{t("backup.importTitle")}</Text>
        <Text style={[styles.hint, isDark && styles.hintDark]}>{t("backup.importHint")}</Text>
        <TextInput
          style={[...input, styles.blob]}
          value={importText}
          onChangeText={setImportText}
          multiline
          autoCapitalize="none"
          autoCorrect={false}
          placeholder={t("backup.pastePlaceholder")}
          placeholderTextColor={placeholderColor}
          testID="backup-import-text"
        />
        <TouchableOpacity style={styles.linkButton} onPress={handlePaste}>
          <Ionicons name="clipboard-outline" size={16} color="#6366f1" />
          <Text style={styles.linkText}>{t("backup.pasteButton")}</Text>
        </TouchableOpacity>
        <Text style={[styles.label, isDark && styles.textDark]}>{t("backup.passwordLabel")}</Text>
        <TextInput
          style={input}
          value={importPassword}
          onChangeText={setImportPassword}
          secureTextEntry
          autoCapitalize="none"
          autoCorrect={false}
          placeholderTextColor={placeholderColor}
          testID="backup-import-password"
        />
        <TouchableOpacity style={button} onPress={handleImport} disabled={busy !== null || !importText.trim()}>
          {busy === "import" ? (
            <ActivityIndicator color={isDark ? "#0a0a0a" : "#ffffff"} />
          ) : (
            <Text style={buttonText}>{t("backup.importButton")}</Text>
          )}
        </TouchableOpacity>
      </ScrollView>
    </KeyboardAvoidingView>
  )
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#ffffff" },
  containerDark: { backgroundColor: "#0a0a0a" },
  content: { padding: 16, paddingBottom: 48 },
  sectionTitle: { fontSize: 18, fontWeight: "600", color: "#0a0a0a", marginTop: 28, marginBottom: 4 },
  textDark: { color: "#ffffff" },
  hint: { fontSize: 13, color: "#666666", marginTop: 4, lineHeight: 19 },
  hintDark: { color: "#888888" },
  label: { fontSize: 14, fontWeight: "600", color: "#0a0a0a", marginTop: 16, marginBottom: 8 },
  input: {
    backgroundColor: "#f5f5f5",
    borderRadius: 8,
    paddingHorizontal: 16,
    paddingVertical: 12,
    fontSize: 16,
    color: "#0a0a0a",
  },
  inputDark: { backgroundColor: "#1a1a1a", color: "#ffffff" },
  blob: { minHeight: 96, maxHeight: 160, marginTop: 12, fontFamily: "monospace", fontSize: 12, textAlignVertical: "top" },
  row: { flexDirection: "row", gap: 12 },
  rowButton: { flex: 1 },
  button: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    padding: 14,
    borderRadius: 12,
    backgroundColor: "#0a0a0a",
    marginTop: 16,
  },
  buttonDark: { backgroundColor: "#ffffff" },
  buttonText: { fontSize: 16, fontWeight: "600", color: "#ffffff" },
  buttonTextDark: { color: "#0a0a0a" },
  linkButton: { flexDirection: "row", alignItems: "center", gap: 6, paddingVertical: 10 },
  linkText: { fontSize: 14, color: "#6366f1", fontWeight: "600" },
})
