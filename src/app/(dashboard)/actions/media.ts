"use server"

import { captureException } from "@sentry/nextjs";
import { v2 as cloudinary } from "cloudinary";

cloudinary.config({
	cloud_name: process.env.NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME,
	api_key: process.env.CLOUDINARY_API_KEY,
	api_secret: process.env.CLOUDINARY_API_SECRET
});

export interface UploadMediaState {
	data: null | {
		url: string | null;
		media_width?: number;
		media_height?: number;
		media_type?: "image" | "video";
		duration?: number;
		cloudinary_public_id?: string;
	};
	error: string | null;
};

export async function uploadMedia(file: File): Promise<UploadMediaState> {

	if (!file) return { data: null, error: "No was file uploaded" };

	const isVideo = file.type.startsWith("video/");
	const isImage = file.type.startsWith("image/");

	if (!isVideo && !isImage) {
		return { data: null, error: "File must be an image or a video" };
	};

	try {

		const arrayBuffer = await file.arrayBuffer();
		const buffer = Buffer.from(arrayBuffer);
		const base64File = `data:${file.type};base64,${buffer.toString("base64")}`;

		const res = await cloudinary.uploader.upload(base64File, {
			folder: "portfolio",
			tags: ['artwork'],
			resource_type: "auto"
		});

		return {
			data: {
				url: res.secure_url,
				media_width: res.width,
				media_height: res.height,
				media_type: res.resource_type as "image" | "video",
				duration: res.duration,
				cloudinary_public_id: res.public_id,
			},
			error: null
		};

	} catch (err) {

		console.error("Cloudinary image upload failed:", err);
		captureException(err);

		const message = err instanceof Error ? err.message : "Upload failed";
		return { data: null, error: message };

	};

};