import { getUploadSignature } from "@/app/(dashboard)/actions/cloudinary";

export async function uploadDirect(file: File) {

	try {

		const sig = await getUploadSignature();
		const form = new FormData();

		form.append("file", file);
		form.append("api_key", sig.apiKey!);
		form.append("timestamp", String(sig.timestamp));
		form.append("signature", sig.signature);
		form.append("folder", sig.folder);
		form.append("tags", "artwork");

		const res = await fetch(
			`https://api.cloudinary.com/v1_1/${sig.cloudName}/auto/upload`,
			{ method: "POST", body: form }
		);

		if (!res.ok) {
			const errBody = await res.json().catch(() => null);
			return { data: null, error: errBody?.error?.message || "Cloudinary upload failed" };
		}

		const data = await res.json();

		return {
			data: {
				url: data.secure_url,
				media_width: data.width,
				media_height: data.height,
				media_type: data.resource_type as "image" | "video",
				duration: data.duration,
				cloudinary_public_id: data.public_id,
			},
			error: null,
		};

	} catch (err) {
		return { data: null, error: err instanceof Error ? err.message : "Upload failed" };
	};

};