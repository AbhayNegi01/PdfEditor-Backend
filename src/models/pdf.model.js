import mongoose, {Schema} from "mongoose";

const pdfSchema = new Schema({
  name: {
    type: String,
    required: true,
    unique: true
  },

  pageCount: { 
    type: Number, 
    required: true 
  },

  pdfUrl: {
    type: String, // cloudinary url
    required: true
  },

  publicId: { 
    type: String, 
    required: true,
    unique: true
  }, // Cloudinary public ID for updates to overwrite existing pdf

  fields: {
    type: [
      {
        fieldType: { 
          type: String, 
          enum: ["text", "radio", "checkbox", "dropdown"],
          required: true 
        },
        position: { 
          x: { type: Number, required: true }, 
          y: { type: Number, required: true },
        },
        width: { 
          type: Number, 
          default: 150 
        },
        height: { 
          type: Number, 
          default: 20 
        },
        pageNumber: { 
          type: Number, 
          required: true 
        },
        label: { 
          type: String, 
          required: true
        }, 
        value: mongoose.Schema.Types.Mixed, 
        options: {
          type: [String],
          validate: {
            validator: function (v) {
              // Ensure options exist only for dropdowns
              if (this.fieldType === "dropdown") return v && v.length > 0;
              return true; // Ignore validation for other field types
            },
            message: "Options are required for dropdown fields.",
          }
        }
      }
    ],
    default: []
  }

}, {timestamps: true});

//pdfSchema.index({ publicId: 1 });

export const Pdf = mongoose.model("Pdf", pdfSchema);