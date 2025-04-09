import multer from "multer";
import { Pdf } from "../models/pdf.model.js";

const generateUniqueName = async (originalName) => {
  let baseName = originalName.replace(/\.pdf$/, ""); // Remove ".pdf"
  let extension = ".pdf";
  let newName = baseName;
  let counter = 1;

  while (await Pdf.findOne({ name: newName + extension })) {
    newName = `${baseName}(${counter})`; // Windows-style naming
    counter++;
  }

  return newName + extension;
};

const storage = multer.diskStorage({
  destination: function (req, file, cb) {
    cb(null, "./public/temp")
  },
  filename: async function (req, file, cb) {
    // cb(null, file.originalname)
    try {
      const uniqueFilename = await generateUniqueName(file.originalname);
      cb(null, uniqueFilename);
    } catch (error) {
      cb(error, null);
    }
  }
});

export const upload = multer({ storage });