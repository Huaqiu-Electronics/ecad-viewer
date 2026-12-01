import JSZip from "jszip";

export class ZipUtils {
    public static async unzipFile(file: Blob): Promise<File[]> {
        const zip = new JSZip();
        const zipContent = await zip.loadAsync(file);
        const files: File[] = [];

        for (const filename in zipContent.files) {
            const zipEntry = zipContent.files[filename];
            if (zipEntry && !zipEntry.dir) {
                const blob = await zipEntry.async("blob");
                // Windows 打包的 zip 条目用反斜杠分隔，而 KiCad 文件里的
                // Sheetfile 等引用使用正斜杠，统一成正斜杠才能匹配上。
                const name = filename.replaceAll("\\", "/");
                files.push(new File([blob], name));
            }
        }

        return files;
    }
}
