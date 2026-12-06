import { Linking } from "react-native";
import { File, Paths } from "expo-file-system";
import * as Sharing from "expo-sharing";

export async function openPdfDocument(params: {
  slug: string;
  title: string;
  url: string;
}): Promise<void> {
  const safeName = `${params.slug.replace(/[^a-zA-Z0-9_-]/g, "_")}.pdf`;
  const target = new File(Paths.cache, safeName);

  const downloadWithTimeout = new Promise<File>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error("PDF download timed out. Please check your connection."));
    }, 20_000);
    File.downloadFileAsync(params.url, target, { idempotent: true }).then(
      (file) => {
        clearTimeout(timer);
        resolve(file);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });

  const downloaded = await downloadWithTimeout;

  if (await File.canPreview(downloaded)) {
    await File.preview(downloaded, {
      title: params.title,
      mimeType: "application/pdf",
    });
    return;
  }

  if (await Sharing.isAvailableAsync()) {
    await Sharing.shareAsync(downloaded.uri, {
      mimeType: "application/pdf",
      dialogTitle: params.title,
    });
    return;
  }

  await Linking.openURL(params.url);
}
