"use client"

import type React from "react";
import { useEffect, useState } from "react";
import { Upload as UploadIcon, Trash2, Loader2, X, ArrowLeft } from "lucide-react";
import { ArtworkMetadata, useUploadFormStore } from "@/stores/useUploadForm";
import { useDragAndDrop } from "@/hooks/useDragAndDrop";
import { uploadMedia } from "@/app/(dashboard)/actions/media";
import { uploadToGalleryBatch } from "@/app/(dashboard)/actions/uploadToGallery";
import { MAX_IMAGE_SIZE, MAX_VIDEO_SIZE } from "@/utils/constants";
import { FileSelector } from "./FileSelector";
import { Button } from "@/components/ui/button";
import { ImageCard } from "./ImageCard";
import { getCollectionsBySection } from "@/utils/supabase/collections";
import { UploadDestionation } from "./UploadDestination";
import { toast } from "sonner";
import { useRouter } from "next/navigation";
import { FILE } from "dns";
import { uploadDirect } from "@/utils/cloudinary";

export interface UploadProgress {
	filename: string
	status: "pending" | "uploading" | "success" | "error"
	error?: string
};

export interface ImageFile extends File {
	id: string;
	preview: string;
};

async function runWithConcurrency<T, R>(
	items: T[],
	worker: (item: T) => Promise<R>,
	limit: number
): Promise<R[]> {

	const results: R[] = new Array(items.length);
	let cursor = 0;

	async function runner() {

		while (cursor < items.length) {
			const index = cursor++;
			results[index] = await worker(items[index]);
		};

	};

	const runners = Array.from({ length: Math.min(limit, items.length) }, runner);
	await Promise.all(runners);

	return results;

};

export function Upload({
	sections: initialSections,
	target,
}: {
	sections: GallerySection[];
	target?: { sectionId: string | null, collectionId: string | null, collections: GalleryCollection[] | null };
}) {

	const router = useRouter();

	const { formData, setGlobalData, addItems, updateItem, removeItem, resetForm } = useUploadFormStore();

	const [sections, setSections] = useState<GallerySection[]>(initialSections);
	const [collections, setCollections] = useState<GalleryCollection[] | null>(target?.collections ?? null);

	const [isLoading, setIsLoading] = useState(false);
	const [uploadProgress, setUploadProgress] = useState<Record<string, UploadProgress>>({});
	const [error, setError] = useState<string | null>(null);
	const [fileError, setFileError] = useState<string | null>(null);

	useEffect(() => {

		if (target?.sectionId) {

			setGlobalData({
				sectionId: target?.sectionId ?? "",
				collectionId: target?.collectionId ?? ""
			});

		} else {

			setGlobalData({
				sectionId: "",
				collectionId: ""
			});

		};

		if (target?.collections) {
			setCollections(target.collections);
		} else if (!target?.sectionId) {
			setCollections(null);
		};

	}, [target, setGlobalData]);

	useEffect(() => {

		if (!formData.sectionId) return;

		(async () => {

			const res = await getCollectionsBySection(formData.sectionId);
			setCollections(res);

		})();

	}, [formData.sectionId]);

	useEffect(() => {
		return () => {
			if (!isLoading) resetForm();
		};
	}, []);

	const toMB = (bytes: number) => (bytes / (1024 * 1024)).toFixed(1);

	const processImages = (files: FileList) => {

		setFileError(null);

		const items: ArtworkMetadata[] = [];
		const rejectedFiles: string[] = [];

		Array.from(files).forEach((file) => {

			const isImage = file.type.startsWith("image/");
			const isVideo = file.type.startsWith("video/");
			if (!isImage && !isVideo) return;

			let limit = isVideo ? MAX_VIDEO_SIZE : MAX_IMAGE_SIZE;

			if (file.size > limit) {
				rejectedFiles.push(`${file.name} (${toMB(file.size)}MB)`);
				return;
			};

			const id = crypto.randomUUID();

			items.push({
				id,
				file,
				preview: URL.createObjectURL(file),
				title: file.name,
				description: ""
			});

		});

		if (rejectedFiles.length > 0) {

			setFileError(
				`Skipped ${rejectedFiles.length} file(s) — images must be under ${toMB(MAX_IMAGE_SIZE)}MB, videos under ${toMB(MAX_VIDEO_SIZE)}MB: ${rejectedFiles.join(", ")}`
			);

			setTimeout(() => setFileError(null), 5000);

			if (items.length === 0) return;

		};

		if (items.length === 0 && rejectedFiles.length === 0) {
			toast("No valid image or video files selected");
			return;
		}

		addItems(items);

		drag.resetDrag();
		if (items.length > 0 && rejectedFiles.length === 0) {
			setError(null);
		}

	};

	const drag = useDragAndDrop(processImages);

	const handleFileInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {

		const files = e.currentTarget.files;

		if (files && files.length > 0) {
			processImages(files);
		};

	};

	const handleSubmit = async (e: React.FormEvent) => {

		e.preventDefault();
		setError(null);

		if (formData.items.length === 0 || !formData.sectionId || !formData.collectionId) {

			toast.error("Missing required fields. Please select a destination and add images.");
			return;

		};

		const hasEmptyTitles = formData.items.some(i => !i.title.trim());

		if (hasEmptyTitles) {

			setError("All items must have a title.");
			toast.error("One or more images are missing a title");
			return;

		};

		setIsLoading(true);

		const initalProgress: Record<string, UploadProgress> = {};
		formData.items.forEach(item => initalProgress[item.id] = { filename: item.title, status: "pending" });

		setUploadProgress(initalProgress);

		const uploadOne = async (galleryItem: ArtworkMetadata) => {

			const itemId = galleryItem.id;

			setUploadProgress(prev => ({
				...prev,
				[itemId]: { ...prev[itemId], status: "uploading" }
			}));

			const { data: cloudData, error: uploadErr } = await uploadDirect(galleryItem.file);

			if (uploadErr || !cloudData?.url) {
				setUploadProgress(prev => ({
					...prev,
					[itemId]: { ...prev[itemId], status: "error", error: uploadErr || "Storage failed" }
				}));
				return null;
			}

			return {
				title: galleryItem.title.trim(),
				description: galleryItem.description,
				collection_id: formData.collectionId,
				width: galleryItem.width ? Number(galleryItem.width) : null,
				height: galleryItem.height ? Number(galleryItem.height) : null,
				media_url: cloudData.url,
				media_width: cloudData.media_width,
				media_height: cloudData.media_height,
				media_type: cloudData.media_type,
				duration: cloudData.duration,
				cloudinary_public_id: cloudData.cloudinary_public_id,
				_itemId: itemId,
			};

		};

		const results = await runWithConcurrency(formData.items, uploadOne, 3);

		const successful = results.filter(Boolean) as NonNullable<typeof results[number]>[];
		const hasError = successful.length !== formData.items.length;

		const uploadItems = successful.map(({ _itemId, ...row }) => row);

		if (uploadItems.length > 0) {
			
			const { error: batchError } = await uploadToGalleryBatch(uploadItems);

			if (batchError) {

				setUploadProgress(prev => {

					const next = { ...prev };

					successful.forEach(s => {
						if (next[s._itemId].status !== "error") {
							next[s._itemId].status = "error";
							next[s._itemId].error = "Database save failed";
						}
					});

					return next;

				});

				console.log(batchError);

				toast.error("Files saved to storage, but database entry failed.");
				setIsLoading(false);

				return;

			};

			setUploadProgress(prev => {

				const next = { ...prev };
				successful.forEach(s => { next[s._itemId].status = "success"; });
				return next;

			});

		};

		setIsLoading(false);

		if (!hasError && uploadItems.length === formData.items.length) {

			toast.success("All items uploaded successfully");
			setTimeout(() => { resetForm(); setUploadProgress({}); }, 2000);

		} else {
			toast.error("Some items failed to upload. Please check errors.");
		};

	};

	function clearSuccessfulItems() {

		const successfulIds = Object.entries(uploadProgress)
			.filter(([_, progress]) => progress.status === "success")
			.map(([id]) => id);

		successfulIds.forEach(id => removeItem(id));

		setUploadProgress(prev => {
			const next = { ...prev };
			successfulIds.forEach(id => delete next[id]);
			return next;
		});

	};

	const uploadCount = Object.values(uploadProgress).filter(p => p.status === "success").length;

	return (

		<div className="h-auto w-full pb-8">

			<div className="w-full h-14 flex items-center justify-between fixed pr-16 bg-dashboard z-30">


				<div className="flex items-center space-x-4">
					<Button
						variant="outline"
						className="bg-dashboard"
						size="icon"
						onClick={() => router.back()}
					>
						<ArrowLeft />
					</Button>
					<p className="text-xl text-black">Upload to gallery</p>
				</div>

				{formData.items.length > 0 && (

					<div className="flex items-center space-x-4">

						{isLoading && (
							<p className="text-sm text-muted-foreground">Files uploaded: {uploadCount}/{formData.items.length}</p>
						)}

						{!isLoading && (

							<div className="flex gap-4">

								<Button
									variant="ghost"
									size="sm"
									className="text-muted-foreground hover:text-destructive"
									onClick={resetForm}
									disabled={isLoading}
								>
									<Trash2 className="mr-2 h-4 w-4" />
									Clear All
								</Button>

								{uploadCount > 0 && (
									<Button
										size="sm"
										className="bg-green-400 hover:bg-green-300"
										onClick={clearSuccessfulItems}
									>
										Clear {uploadCount} Finished
									</Button>
								)}

							</div>

						)}

						<Button
							size="sm"
							onClick={handleSubmit}
							disabled={isLoading}
						>
							{isLoading ? (
								<Loader2 className="animate-spin h-4 w-4" />
							) : (
								<>
									<UploadIcon className="mr-2 h-4 w-4" />
									Upload {formData.items.length} {formData.items.length === 1 ? "file" : "files"}
								</>
							)}
						</Button>

					</div>

				)}

			</div>

			<div className="pt-18 mb-8 space-y-4">

				<UploadDestionation
					formData={formData}
					onChange={(sectionId, collectionId) => setGlobalData({ sectionId, collectionId })}
					sections={sections}
					onSectionsChange={setSections}
					collections={collections}
					onCollectionsChange={setCollections}
				/>

				<FileSelector
					drag={drag}
					onInputChange={handleFileInputChange}
				/>

				{(fileError || error) && (
					<div className="p-4 rounded-lg bg-red-50 border border-red-200 flex justify-between">
						<p className="text-sm text-red-600">{fileError || error}</p>

						<button
							onClick={() => setFileError(null)}
							className="text-red-700 cursor-pointer"
						>
							<X size={18} />
						</button>

					</div>
				)}

			</div>

			<div className="grid grid-cols-5 gap-2">

				{formData.items.map((item, index) => (

					<ImageCard
						key={index}
						data={item}
						onRemove={removeItem}
						onUpdate={updateItem}
						progress={uploadProgress[item.id]}
						disabled={isLoading}
					/>

				))}

			</div>

		</div>

	);

};