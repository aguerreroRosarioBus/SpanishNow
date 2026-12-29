const { DataTypes } = require('sequelize');
const sequelize = require('../config/database');
const { slugify, uniqueSlug } = require('../utils/slug');

const Course = sequelize.define('Course', {
  id: {
    type: DataTypes.INTEGER,
    primaryKey: true,
    autoIncrement: true
  },
  title: {
    type: DataTypes.STRING(200),
    allowNull: false
  },
  description: {
    type: DataTypes.TEXT,
    allowNull: true
  },
  level: {
    type: DataTypes.ENUM('A1', 'A2', 'B1', 'B2', 'C1', 'C2'),
    allowNull: false
  },
  teacherId: {
    type: DataTypes.INTEGER,
    allowNull: false,
    references: {
      model: 'users',
      key: 'id'
    }
  },
  imageUrl: {
    type: DataTypes.STRING(500),
    allowNull: true
  },
  // Public URL of the sales page. Generated from the title when missing (see hook below).
  slug: {
    type: DataTypes.STRING(160),
    allowNull: true,
    unique: true
  },
  // In cents. 0 = free.
  price: {
    type: DataTypes.INTEGER,
    allowNull: false,
    defaultValue: 0
  },
  currency: {
    type: DataTypes.STRING(3),
    allowNull: false,
    defaultValue: 'usd'
  },
  isPublished: {
    type: DataTypes.BOOLEAN,
    allowNull: false,
    defaultValue: false
  },
  salesDescription: {
    type: DataTypes.TEXT,
    allowNull: true
  },
  // Welcome video: normalised embed URL (YouTube, Vimeo or Bunny), see utils/videoUrl.js.
  introVideoUrl: {
    type: DataTypes.STRING(500),
    allowNull: true
  },
  // Series: the course offered after this one (same teacher) and the coupon offered with it.
  nextCourseId: {
    type: DataTypes.INTEGER,
    allowNull: true,
    references: { model: 'courses', key: 'id' }
  },
  nextCourseCouponId: {
    type: DataTypes.INTEGER,
    allowNull: true,
    references: { model: 'coupons', key: 'id' }
  },
  // Sold on Hotmart: the Hotmart product id (matched against its purchase webhook) and the checkout link "Buy now" opens.
  hotmartProductId: {
    type: DataTypes.STRING(40),
    allowNull: true,
    unique: 'courses_hotmart_product'
  },
  hotmartCheckoutUrl: {
    type: DataTypes.STRING(500),
    allowNull: true
  },
  hotmartOwnAccount: {
    type: DataTypes.BOOLEAN,
    allowNull: false,
    defaultValue: false
  },
  // Oferta elegida desde la cuenta de Hotmart (de ahí salen precio, moneda y enlace) y última comprobación contra Hotmart.
  hotmartOfferCode: { type: DataTypes.STRING(40), allowNull: true },
  // Desde cuándo está vinculado al producto actual: antes de esa fecha no se recuperan compras directas.
  hotmartLinkedAt: { type: DataTypes.DATE, allowNull: true },
  hotmartCheck: { type: DataTypes.JSON, allowNull: true }
}, {
  timestamps: true,
  tableName: 'courses',
  hooks: {
    // A course always ends up with a slug once saved, so publishing never leaves a page without URL.
    beforeSave: async (course, options) => {
      if (course.changed('hotmartProductId')) {
        course.hotmartLinkedAt = course.hotmartProductId ? new Date() : null;
        if (options.fields && !options.fields.includes('hotmartLinkedAt')) options.fields.push('hotmartLinkedAt');
      }
      if (course.slug || !course.title) return;
      const { Op } = require('sequelize');
      const base = slugify(course.title);
      course.slug = await uniqueSlug(base, async candidate => Boolean(await Course.findOne({
        where: { slug: candidate, ...(course.id ? { id: { [Op.ne]: course.id } } : {}) },
        attributes: ['id']
      })));
    }
  }
});

module.exports = Course;
